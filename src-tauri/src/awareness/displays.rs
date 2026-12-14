use std::sync::OnceLock;

use regex::Regex;
use serde::Serialize;

use crate::win32::{self, CaptureError, MonitorInfo};
use crate::{ocr, policy};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenText {
    pub monitor_index: usize,
    pub text: String,
}

/// A disconnected, explicitly requested monitor must never fall back to the pointer or another app.
pub(super) fn parse_monitor_hint(
    hint: &str,
    monitors: &[MonitorInfo],
) -> Result<Option<usize>, String> {
    static MONITOR: OnceLock<Regex> = OnceLock::new();
    let pattern = MONITOR.get_or_init(|| {
        Regex::new(concat!(
            r"(?ix)\b(?:",
            r"(left|right|top|bottom|primary|main|first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th)\s+(?:screen|monitor|display)",
            r"|(?:screen|monitor|display)\s*\#?\s*(\d+|one|two|three|four|five|six)",
            r"|m(\d{1,2}))\b"
        )).unwrap()
    });
    let Some(parts) = pattern.captures(hint) else {
        return Ok(None);
    };
    let word = parts
        .iter()
        .skip(1)
        .flatten()
        .next()
        .unwrap()
        .as_str()
        .to_ascii_lowercase();
    let index = match word.as_str() {
        "left" => monitors.iter().min_by_key(|m| m.x).map(|m| m.index),
        "right" => monitors.iter().max_by_key(|m| m.x).map(|m| m.index),
        "top" => monitors.iter().min_by_key(|m| m.y).map(|m| m.index),
        "bottom" => monitors.iter().max_by_key(|m| m.y).map(|m| m.index),
        "main" | "primary" => monitors.iter().find(|m| m.is_primary).map(|m| m.index),
        "first" | "1st" | "one" => Some(1),
        "second" | "2nd" | "two" => Some(2),
        "third" | "3rd" | "three" => Some(3),
        "fourth" | "4th" | "four" => Some(4),
        "fifth" | "5th" | "five" => Some(5),
        "sixth" | "6th" | "six" => Some(6),
        n => n.parse().ok(),
    };
    match index {
        Some(index) if monitors.iter().any(|m| m.index == index) => Ok(Some(index)),
        _ => Err(format!("No connected display matches '{}'.", &parts[0])),
    }
}

pub(super) struct Overview {
    pub summary: String,
    pub screens: Vec<ScreenText>,
    pub privacy_blocked: bool,
}

enum Reading {
    Private,
    Unavailable,
    Text(String),
}

pub(super) fn inspect_all(monitors: &[MonitorInfo]) -> Result<Overview, String> {
    // Process one display at a time to avoid simultaneously holding several 4K frames.
    collect_overview(monitors, |m| {
        match win32::capture_region_rgba(m.x, m.y, m.width as i32, m.height as i32) {
            Ok((image, false)) => ocr::recognize_screen(&image)
                .map(Reading::Text)
                .unwrap_or(Reading::Unavailable),
            Err(CaptureError::Privacy) | Ok((_, true)) => Reading::Private,
            Err(CaptureError::Unavailable(_)) => Reading::Unavailable,
        }
    })
}

fn collect_overview(
    monitors: &[MonitorInfo],
    read: impl Fn(&MonitorInfo) -> Reading,
) -> Result<Overview, String> {
    let mut screens = Vec::new();
    let mut lines = Vec::new();
    let mut protected_count = 0;
    let mut failures = 0;
    let per_display = (6000 / monitors.len().max(1)).min(1600);
    for m in monitors {
        let description = match read(m) {
            Reading::Private => {
                protected_count += 1;
                "Skipped for privacy or capture protection.".to_string()
            }
            Reading::Unavailable => {
                failures += 1;
                "Capture or OCR unavailable.".to_string()
            }
            Reading::Text(text) if text.trim().is_empty() => "No readable text.".to_string(),
            Reading::Text(raw) => {
                // Redact before truncation. Keep status labels and titles out of text matching.
                let normalized = raw.split_whitespace().collect::<Vec<_>>().join(" ");
                let text: String = policy::redact_notification_text(&normalized)
                    .chars()
                    .take(12_000)
                    .collect();
                let mut excerpt: String = text.chars().take(per_display).collect();
                if excerpt.len() < text.len() {
                    excerpt.push('…');
                }
                screens.push(ScreenText {
                    monitor_index: m.index,
                    text,
                });
                excerpt
            }
        };
        lines.push(format!("{}: {}", m.label, description));
    }
    if failures == monitors.len() {
        return Err(
            "I couldn't read any displays. Check screen access and Windows OCR language support."
                .into(),
        );
    }
    Ok(Overview {
        summary: lines.join("\n"),
        screens,
        privacy_blocked: !monitors.is_empty() && protected_count == monitors.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(index: usize, x: i32, y: i32) -> MonitorInfo {
        MonitorInfo {
            index,
            name: format!("DISPLAY{index}"),
            label: format!("Monitor {index}"),
            x,
            y,
            width: 1920,
            height: 1080,
            is_primary: x == 0 && y == 0,
            has_rom: false,
            top_window: None,
        }
    }

    #[test]
    fn distinguishes_display_numbers_spoken_names_and_physical_positions() {
        let mons = [monitor(1, -1920, 0), monitor(2, 0, -1080), monitor(3, 0, 0)];
        for (hint, index) in [
            ("check monitor 2", 2),
            ("look at my left screen", 1),
            ("check the second display", 2),
            ("check main screen", 3),
            ("primary display", 3),
            ("top screen", 2),
            ("Monitor two", 2),
            ("screen#3", 3),
            ("display2", 2),
            ("m1", 1),
        ] {
            assert_eq!(parse_monitor_hint(hint, &mons), Ok(Some(index)), "{hint}");
        }
        assert_eq!(parse_monitor_hint("check chrome", &mons), Ok(None));
        assert_eq!(parse_monitor_hint("m365", &mons), Ok(None));
        assert_eq!(parse_monitor_hint("primary care", &mons), Ok(None));
        assert!(parse_monitor_hint("monitor 10", &mons).is_err());
        assert!(parse_monitor_hint("fourth display", &mons).is_err());
    }

    #[test]
    fn overview_keeps_text_separate_from_status_and_reserves_space_for_every_display() {
        let mons = [monitor(1, -1920, 0), monitor(2, 0, 0), monitor(3, 1920, 0)];
        let view = collect_overview(&mons, |m| match m.index {
            1 => Reading::Text(format!("verification code 123456 {}", "α".repeat(4000))),
            2 => Reading::Private,
            _ => Reading::Text("Build  \n  complete".into()),
        })
        .unwrap();
        assert!(!view.privacy_blocked);
        assert!(!view.summary.contains("123456"));
        assert!(view.summary.contains("Monitor 2: Skipped"));
        assert!(view.summary.ends_with("Monitor 3: Build complete"));
        assert!(view.summary.chars().count() < 2000);
        assert_eq!(view.screens.len(), 2);
        assert!(!view.screens[0].text.contains("123456"));
        assert_eq!(view.screens[1].monitor_index, 3);
        assert_eq!(view.screens[1].text, "Build complete");

        let protected = collect_overview(&mons, |_| Reading::Private).unwrap();
        assert!(protected.privacy_blocked);
        assert!(protected.screens.is_empty());
        assert!(collect_overview(&mons, |_| Reading::Unavailable).is_err());
        let empty = collect_overview(&mons, |_| Reading::Text(String::new())).unwrap();
        assert!(!empty.privacy_blocked);
        assert!(empty.screens.is_empty());
    }
}
