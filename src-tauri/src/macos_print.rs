//! macOS CUPS 打印机发现、能力读取、任务提交与取消。
#[cfg(target_os = "macos")]
use std::{path::Path, process::Command};

use crate::PrinterOption;
#[cfg(target_os = "macos")]
use crate::{normalize_page_range, PrintSettings, PrinterCapabilities, PrinterInfo, SubmitResult};

#[cfg(target_os = "macos")]
fn command_output(program: &str, args: &[&str]) -> Result<String, String> {
    let output = Command::new(program)
        .args(args)
        .output()
        .map_err(|error| format!("Could not run {program}: {error}"))?;
    if !output.status.success() {
        let error = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if error.is_empty() {
            format!("{program} exited with {}", output.status)
        } else {
            error
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

pub(crate) fn parse_print_job_id(raw: &str) -> Option<String> {
    raw.split(|char: char| {
        !char.is_ascii_alphanumeric() && char != '-' && char != '_' && char != '.'
    })
    .find(|part| {
        part.rsplit_once('-').is_some_and(|(prefix, suffix)| {
            !prefix.is_empty()
                && !suffix.is_empty()
                && suffix.chars().all(|char| char.is_ascii_digit())
        })
    })
    .map(ToOwned::to_owned)
}

pub(crate) fn print_job_destination(job_id: &str) -> Option<&str> {
    let (destination, sequence) = job_id.rsplit_once('-')?;
    (!destination.is_empty()
        && !sequence.is_empty()
        && sequence.chars().all(|char| char.is_ascii_digit()))
    .then_some(destination)
}

pub(crate) fn parse_default_destination<'a>(
    raw: &str,
    destinations: &'a [&str],
) -> Option<&'a str> {
    let output = raw.trim();
    let separator = output
        .char_indices()
        .filter(|(_, character)| matches!(character, ':' | '：'))
        .map(|(index, character)| index + character.len_utf8())
        .next_back()?;
    let candidate = output[separator..].trim();
    destinations
        .iter()
        .copied()
        .find(|destination| *destination == candidate)
}

pub(crate) fn supports_duplex(options: &[PrinterOption]) -> bool {
    options.iter().any(|option| {
        let value = option.value.to_ascii_lowercase();
        value.contains("duplex") || value.starts_with("two-sided") || value.starts_with("two_sided")
    })
}

pub(crate) fn supports_color(options: &[PrinterOption]) -> bool {
    options.iter().any(|option| {
        let value = option.value.to_ascii_lowercase();
        value.contains("color") || value.contains("rgb") || value.contains("cmy")
    })
}

pub(crate) fn parse_printer_option(line: &str) -> Option<(String, Vec<PrinterOption>)> {
    let (heading, values) = line.split_once(':')?;
    let key = heading.split('/').next()?.trim().to_string();
    let raw_tokens: Vec<&str> = values.split_whitespace().collect();
    let has_labeled_choices = raw_tokens
        .iter()
        .any(|token| token.trim_start_matches('*').contains('/'));

    if !has_labeled_choices {
        let options = raw_tokens
            .into_iter()
            .filter_map(|token| {
                let is_default = token.starts_with('*');
                let value = token.trim_start_matches('*');
                (!value.is_empty()).then(|| PrinterOption {
                    value: value.to_string(),
                    label: value.replace('_', " "),
                    is_default,
                })
            })
            .collect::<Vec<_>>();
        return (!options.is_empty()).then_some((key, options));
    }

    let mut options = Vec::new();
    let mut current: Option<PrinterOption> = None;

    for token in raw_tokens {
        let starts_choice = token.trim_start_matches('*').contains('/');
        if starts_choice {
            if let Some(option) = current.take() {
                options.push(option);
            }
            let is_default = token.starts_with('*');
            let raw = token.trim_start_matches('*');
            let (value, label) = raw.split_once('/')?;
            if !value.is_empty() {
                current = Some(PrinterOption {
                    value: value.to_string(),
                    label: label.replace('_', " "),
                    is_default,
                });
            }
        } else if let Some(option) = current.as_mut() {
            if !option.label.is_empty() {
                option.label.push(' ');
            }
            option.label.push_str(&token.replace('_', " "));
        }
    }
    if let Some(option) = current {
        options.push(option);
    }

    if options.is_empty() {
        return None;
    }
    Some((key, options))
}

#[cfg(target_os = "macos")]
fn parse_printer_options(output: &str) -> Vec<(String, Vec<PrinterOption>)> {
    output.lines().filter_map(parse_printer_option).collect()
}

fn find_printer_option<'a>(
    groups: &'a [(String, Vec<PrinterOption>)],
    keys: &[&str],
) -> Option<(&'a str, &'a [PrinterOption])> {
    groups.iter().find_map(|(key, options)| {
        keys.iter()
            .any(|candidate| key.eq_ignore_ascii_case(candidate))
            .then_some((key.as_str(), options.as_slice()))
    })
}

fn find_option_value<'a>(options: &'a [PrinterOption], candidates: &[&str]) -> Option<&'a str> {
    options.iter().find_map(|option| {
        candidates
            .iter()
            .any(|candidate| option.value.eq_ignore_ascii_case(candidate))
            .then_some(option.value.as_str())
    })
}

fn printer_assignment(key: &str, value: &str) -> String {
    format!("{key}={value}")
}

/// 驱动与标准 IPP 参数保持一致，显式单面不能依赖打印机默认值。
pub(crate) fn duplex_assignments(
    groups: &[(String, Vec<PrinterOption>)],
    mode: &str,
) -> Result<Vec<String>, String> {
    let (candidates, standard) = match mode {
        "long" => (
            &["DuplexNoTumble", "two-sided-long-edge"][..],
            "sides=two-sided-long-edge",
        ),
        "short" => (
            &["DuplexTumble", "two-sided-short-edge"][..],
            "sides=two-sided-short-edge",
        ),
        "none" => (&["None", "one-sided"][..], "sides=one-sided"),
        _ => return Err("Invalid duplex mode".into()),
    };
    let mut assignments = Vec::new();
    if let Some((key, options)) = find_printer_option(groups, &["Duplex", "sides", "print-sides"]) {
        let value = find_option_value(options, candidates)
            .ok_or("The selected duplex mode is not supported by this printer.")?;
        let driver = printer_assignment(key, value);
        if driver != standard {
            assignments.push(driver);
        }
    }
    assignments.push(standard.into());
    Ok(assignments)
}

#[cfg(target_os = "macos")]
pub(crate) fn list() -> Result<Vec<PrinterInfo>, String> {
    // `lpstat -p/-d` 会本地化文本输出，`-e` 逐行输出目标名避免语言依赖。
    let destinations = command_output("lpstat", &["-e"])?;
    let default_listing = command_output("lpstat", &["-d"]).unwrap_or_default();
    let names: Vec<&str> = destinations
        .lines()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .collect();
    let default_destination = parse_default_destination(&default_listing, &names);

    Ok(names
        .iter()
        .copied()
        .map(|name| PrinterInfo {
            name: name.to_string(),
            is_default: default_destination == Some(name),
            state: "detected".to_string(),
        })
        .collect())
}

#[cfg(target_os = "macos")]
pub(crate) fn capabilities(printer: &str) -> Result<PrinterCapabilities, String> {
    let output = command_output("lpoptions", &["-p", printer, "-l"])?;
    let mut capabilities = PrinterCapabilities::default();

    for (key, options) in parse_printer_options(&output) {
        if key.eq_ignore_ascii_case("PageSize") || key.eq_ignore_ascii_case("media") {
            capabilities.media = options;
        } else if key.eq_ignore_ascii_case("InputSlot") || key.eq_ignore_ascii_case("MediaSource") {
            capabilities.trays = options;
        } else if key.eq_ignore_ascii_case("cupsPrintQuality")
            || key.eq_ignore_ascii_case("print-quality")
        {
            capabilities.qualities = options;
        } else if key.eq_ignore_ascii_case("Duplex")
            || key.eq_ignore_ascii_case("sides")
            || key.eq_ignore_ascii_case("print-sides")
        {
            capabilities.supports_duplex = supports_duplex(&options);
        } else if key.eq_ignore_ascii_case("ColorModel")
            || key.eq_ignore_ascii_case("ColorMode")
            || key.eq_ignore_ascii_case("print-color-mode")
        {
            capabilities.supports_color = supports_color(&options);
        }
    }

    Ok(capabilities)
}

#[cfg(target_os = "macos")]
pub(crate) fn submit(
    path: &str,
    printer: &str,
    settings: &PrintSettings,
) -> Result<SubmitResult, String> {
    if !Path::new(path).is_file() {
        return Err("The selected PDF no longer exists.".to_string());
    }
    let page_range =
        normalize_page_range(&settings.page_range)?.map(|value| format!("page-ranges={value}"));
    // 能力读取失败时停止提交，不猜测驱动参数。
    let driver_options =
        parse_printer_options(&command_output("lpoptions", &["-p", printer, "-l"])?);
    let copies = settings.copies.clamp(1, 99).to_string();
    let duplex = duplex_assignments(&driver_options, &settings.duplex)?;
    let color = match settings.color.as_str() {
        "grayscale" | "color" => {
            if let Some((key, options)) = find_printer_option(
                &driver_options,
                &["ColorModel", "ColorMode", "print-color-mode"],
            ) {
                let candidates = if settings.color == "grayscale" {
                    &["Gray", "Grayscale", "Monochrome", "Mono", "Black"][..]
                } else {
                    &["RGB", "Color", "CMYK"][..]
                };
                let value = find_option_value(options, candidates).ok_or_else(|| {
                    format!("The selected color mode is not supported by {printer}.")
                })?;
                Some(printer_assignment(key, value))
            } else if settings.color == "grayscale" {
                Some("print-color-mode=monochrome".to_string())
            } else {
                Some("print-color-mode=color".to_string())
            }
        }
        _ => None,
    };
    let orientation = match settings.orientation.as_str() {
        "portrait" => Some("orientation-requested=3"),
        "landscape" => Some("orientation-requested=4"),
        _ => None,
    };
    let scale = if settings.scale == "actual" {
        "scaling=100"
    } else {
        "fit-to-page"
    };
    let media = if let Some((key, options)) =
        find_printer_option(&driver_options, &["PageSize", "media"])
    {
        let value = find_option_value(options, &[settings.media.as_str()])
            .ok_or_else(|| format!("The selected paper size is not supported by {printer}."))?;
        printer_assignment(key, value)
    } else {
        format!("media={}", settings.media)
    };
    let pages_per_sheet = format!(
        "number-up={}",
        match settings.pages_per_sheet {
            2 | 4 | 6 | 9 | 16 => settings.pages_per_sheet,
            _ => 1,
        }
    );
    let page_set = match settings.page_set.as_str() {
        "odd" => Some("page-set=odd"),
        "even" => Some("page-set=even"),
        _ => None,
    };
    let tray = if settings.tray.is_empty() {
        None
    } else if let Some((key, options)) =
        find_printer_option(&driver_options, &["InputSlot", "MediaSource"])
    {
        let value = find_option_value(options, &[settings.tray.as_str()])
            .ok_or_else(|| format!("The selected paper source is not supported by {printer}."))?;
        Some(printer_assignment(key, value))
    } else {
        Some(format!("InputSlot={}", settings.tray))
    };
    let quality = match settings.quality.as_str() {
        "draft" | "normal" | "high" => {
            if let Some((key, options)) =
                find_printer_option(&driver_options, &["cupsPrintQuality", "print-quality"])
            {
                let candidates = match settings.quality.as_str() {
                    "draft" => &["Draft", "3"][..],
                    "high" => &["High", "Best", "5"][..],
                    _ => &["Normal", "4"][..],
                };
                let value = find_option_value(options, candidates).ok_or_else(|| {
                    format!("The selected print quality is not supported by {printer}.")
                })?;
                Some(printer_assignment(key, value))
            } else {
                Some(match settings.quality.as_str() {
                    "draft" => "print-quality=3".to_string(),
                    "high" => "print-quality=5".to_string(),
                    _ => "print-quality=4".to_string(),
                })
            }
        }
        _ => None,
    };
    let mut args = vec![
        "-d",
        printer,
        "-n",
        copies.as_str(),
        "-o",
        scale,
        "-o",
        media.as_str(),
    ];
    for value in &duplex {
        args.extend(["-o", value.as_str()]);
    }
    if let Some(value) = color.as_deref() {
        args.extend(["-o", value]);
    }
    if let Some(value) = orientation {
        args.extend(["-o", value]);
    }
    if let Some(value) = page_range.as_deref() {
        args.extend(["-o", value]);
    }
    args.extend(["-o", pages_per_sheet.as_str()]);
    if settings.copies > 1 {
        args.extend([
            "-o",
            if settings.collate {
                "collate=true"
            } else {
                "collate=false"
            },
        ]);
    }
    if settings.reverse {
        args.extend(["-o", "outputorder=reverse"]);
    }
    if let Some(value) = page_set {
        args.extend(["-o", value]);
    }
    if let Some(value) = tray.as_deref() {
        args.extend(["-o", value]);
    }
    if let Some(value) = quality.as_deref() {
        args.extend(["-o", value]);
    }
    args.push(path);
    let raw = command_output("lp", &args)?;
    let job_id = parse_print_job_id(&raw).ok_or_else(|| {
        format!("macOS accepted the print job but returned an unrecognized job id: {raw}")
    })?;
    Ok(SubmitResult { job_id, raw })
}

#[cfg(target_os = "macos")]
pub(crate) fn cancel(job_id: &str) -> Result<(), String> {
    print_job_destination(job_id).ok_or_else(|| format!("Unrecognized print job id: {job_id}"))?;
    command_output("cancel", &[job_id]).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn option(value: &str) -> PrinterOption {
        PrinterOption {
            value: value.to_string(),
            label: value.to_string(),
            is_default: false,
        }
    }

    #[test]
    fn overrides_duplex_default_for_airprint_without_submitting() {
        let groups = vec![parse_printer_option(
            "Duplex/2-Sided Printing: None *DuplexNoTumble DuplexTumble",
        )
        .unwrap()];
        assert_eq!(
            duplex_assignments(&groups, "none").unwrap(),
            vec!["Duplex=None", "sides=one-sided"]
        );
        assert_eq!(
            duplex_assignments(&groups, "short").unwrap(),
            vec!["Duplex=DuplexTumble", "sides=two-sided-short-edge"]
        );
        let unsupported = vec![("Duplex".into(), vec![option("DuplexNoTumble")])];
        assert!(duplex_assignments(&unsupported, "none").is_err());
    }

    #[test]
    fn parses_localized_lp_job_id() {
        let raw = "请求标识符是 HP_Color_LaserJet_MFP_E78523__ABEB24_-68（1 个文件）";
        assert_eq!(
            parse_print_job_id(raw).as_deref(),
            Some("HP_Color_LaserJet_MFP_E78523__ABEB24_-68")
        );
    }

    #[test]
    fn parses_english_lp_job_id() {
        let raw = "request id is Office.Printer-42 (1 file(s))";
        assert_eq!(
            parse_print_job_id(raw).as_deref(),
            Some("Office.Printer-42")
        );
    }

    #[test]
    fn rejects_non_job_text() {
        assert_eq!(parse_print_job_id("printer is ready"), None);
    }

    #[test]
    fn derives_destination_from_system_job_id() {
        let job_id = "Office-Printer_A-42";
        assert_eq!(print_job_destination(job_id), Some("Office-Printer_A"));
    }

    #[test]
    fn finds_default_destination_without_parsing_localized_label() {
        let destinations = ["Office", "HP_Color_LaserJet_MFP_E78523__ABEB24_"];
        assert_eq!(
            parse_default_destination(
                "系统默认目的位置：HP_Color_LaserJet_MFP_E78523__ABEB24_",
                &destinations
            ),
            Some("HP_Color_LaserJet_MFP_E78523__ABEB24_")
        );
        assert_eq!(parse_default_destination("no default", &["default"]), None);
    }

    #[test]
    fn detects_duplex_and_color_from_values() {
        assert!(supports_duplex(&[option("None"), option("DuplexNoTumble")]));
        assert!(!supports_duplex(&[option("None")]));
        assert!(supports_color(&[option("Gray"), option("RGB")]));
        assert!(!supports_color(&[option("Gray"), option("BlackOnly")]));
    }

    #[test]
    fn parses_driver_choices_with_labels_containing_spaces() {
        let (key, options) =
            parse_printer_option("PageSize/Media Size: A4/A4 *Letter/US Letter Legal/US Legal")
                .unwrap();
        assert_eq!(key, "PageSize");
        assert_eq!(options.len(), 3);
        assert_eq!(options[1].value, "Letter");
        assert_eq!(options[1].label, "US Letter");
        assert!(options[1].is_default);
        assert_eq!(options[2].label, "US Legal");
    }

    #[test]
    fn parses_driver_choices_without_display_labels() {
        let (key, options) =
            parse_printer_option("Duplex/2-Sided Printing: None *DuplexNoTumble DuplexTumble")
                .unwrap();
        assert_eq!(key, "Duplex");
        assert_eq!(options.len(), 3);
        assert_eq!(options[0].value, "None");
        assert_eq!(options[1].value, "DuplexNoTumble");
        assert!(options[1].is_default);
        assert_eq!(options[2].value, "DuplexTumble");
    }
}
