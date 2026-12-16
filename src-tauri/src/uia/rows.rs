//! Read-only control discovery for a bound tickets or chat window.
use super::UiElementMark;

const MAX_MARKS: usize = 192;

pub(super) fn label(name: &str, list_app: bool) -> String {
    crate::policy::redact_notification_text(name.trim())
        .chars()
        .take(if list_app { 180 } else { 48 })
        .collect()
}

fn priority(role: &str) -> u8 {
    match role {
        "Edit" | "ComboBox" => 0,
        "ListItem" | "TreeItem" | "DataItem" => 1,
        "Link" => 2,
        "Button" => 3,
        "Text" => 5,
        _ => 4,
    }
}

fn finish(mut marks: Vec<UiElementMark>) -> Vec<UiElementMark> {
    marks.sort_by_key(|m| (priority(&m.role), m.abs_y, m.abs_x));
    let mut out: Vec<UiElementMark> = Vec::new();
    for mut mark in marks {
        // A row and its nested link can report the same label. Distinct
        // positions remain separate, including adjacent same-name rows.
        if out.iter().any(|prev| {
            prev.name == mark.name
                && ((prev.abs_x == mark.abs_x && prev.abs_y == mark.abs_y)
                    || (priority(&prev.role) == 1
                        && priority(&mark.role) > 1
                        && prev.abs_y.abs_diff(mark.abs_y) <= 4
                        && prev.abs_x.abs_diff(mark.abs_x) < prev.width as u32 / 2))
        }) {
            continue;
        }
        mark.id = out.len() + 1;
        out.push(mark);
    }
    // Dropping a duplicate below the cap could make a target look unique.
    // Request a narrower list instead of returning misleading partial matches.
    if out.len() > MAX_MARKS {
        return Vec::new();
    }
    out
}

struct Candidate {
    role: &'static str,
    name: String,
    rect: [i32; 4],
    focused: bool,
    interactive: bool,
}

impl Candidate {
    fn visible(
        self,
        [x, y, w, h]: [i32; 4],
        [left, top, right, bottom]: [i32; 4],
        belongs_to_window: impl Fn(i32, i32) -> bool,
    ) -> Option<UiElementMark> {
        if self.role == "Text" && !self.interactive {
            return None;
        }
        let [l, t, r, b] = self.rect;
        let width = r.checked_sub(l)?;
        let height = b.checked_sub(t)?;
        if !(8..=w).contains(&width) || !(8..=h).contains(&height) {
            return None;
        }
        let abs_x = l + width / 2;
        let abs_y = t + height / 2;
        if !(left..right).contains(&abs_x)
            || !(top..bottom).contains(&abs_y)
            || !belongs_to_window(abs_x, abs_y)
        {
            return None;
        }
        let name = label(&self.name, true);
        if name.is_empty() && !matches!(self.role, "Edit" | "ComboBox") {
            return None;
        }
        Some(UiElementMark {
            id: 0,
            name,
            role: self.role.into(),
            abs_x,
            abs_y,
            width,
            height,
            norm_x: f64::from(abs_x - x) / f64::from(w),
            norm_y: f64::from(abs_y - y) / f64::from(h),
            focused: self.focused,
        })
    }
}

#[cfg(target_os = "windows")]
use windows::Win32::UI::Accessibility::*;

/// Fetch visible control properties in one provider call instead of walking
/// hundreds of descendants one COM round trip at a time.
#[cfg(target_os = "windows")]
#[allow(non_upper_case_globals)]
pub(super) unsafe fn collect(
    uia: &IUIAutomation,
    root: &IUIAutomationElement,
    area: [i32; 4],
    clip: [i32; 4],
    belongs_to_window: impl Fn(i32, i32) -> bool,
) -> windows::core::Result<Vec<UiElementMark>> {
    use windows::core::VARIANT;
    let mut types = Vec::new();
    for kind in [
        UIA_ListItemControlTypeId,
        UIA_DataItemControlTypeId,
        UIA_TreeItemControlTypeId,
        UIA_TextControlTypeId,
        UIA_ButtonControlTypeId,
        UIA_HyperlinkControlTypeId,
        UIA_EditControlTypeId,
        UIA_ComboBoxControlTypeId,
        UIA_CheckBoxControlTypeId,
        UIA_RadioButtonControlTypeId,
        UIA_MenuItemControlTypeId,
        UIA_TabItemControlTypeId,
    ] {
        types.push(Some(uia.CreatePropertyCondition(
            UIA_ControlTypePropertyId,
            &VARIANT::from(kind.0),
        )?));
    }
    let filter = uia.CreateAndConditionFromNativeArray(&[
        Some(uia.CreateOrConditionFromNativeArray(&types)?),
        Some(uia.CreatePropertyCondition(UIA_IsOffscreenPropertyId, &VARIANT::from(false))?),
        Some(uia.CreatePropertyCondition(UIA_IsEnabledPropertyId, &VARIANT::from(true))?),
        Some(uia.CreatePropertyCondition(UIA_IsPasswordPropertyId, &VARIANT::from(false))?),
    ])?;
    let cache = uia.CreateCacheRequest()?;
    cache.SetTreeScope(TreeScope_Element)?;
    cache.SetAutomationElementMode(AutomationElementMode_None)?;
    for property in [
        UIA_ControlTypePropertyId,
        UIA_NamePropertyId,
        UIA_BoundingRectanglePropertyId,
        UIA_HasKeyboardFocusPropertyId,
        UIA_IsKeyboardFocusablePropertyId,
        UIA_IsInvokePatternAvailablePropertyId,
        UIA_IsSelectionItemPatternAvailablePropertyId,
        UIA_IsPasswordPropertyId,
        UIA_IsOffscreenPropertyId,
        UIA_IsEnabledPropertyId,
    ] {
        cache.AddProperty(property)?;
    }
    let nodes = root.FindAllBuildCache(TreeScope_Descendants, &filter, &cache)?;
    let count = nodes.Length()?;
    if count > 1024 {
        return Ok(Vec::new());
    }
    let mut marks = Vec::new();
    for index in 0..count {
        let node = nodes.GetElement(index)?;
        if node.CachedIsPassword()?.as_bool()
            || node.CachedIsOffscreen()?.as_bool()
            || !node.CachedIsEnabled()?.as_bool()
        {
            continue;
        }
        let role = match node.CachedControlType()? {
            UIA_ListItemControlTypeId => "ListItem",
            UIA_DataItemControlTypeId => "DataItem",
            UIA_TreeItemControlTypeId => "TreeItem",
            UIA_TextControlTypeId => "Text",
            other => match super::role_label(other.0) {
                Some(role) => role,
                None => continue,
            },
        };
        let interactive = role != "Text"
            || node.CachedIsKeyboardFocusable()?.as_bool()
            || [
                UIA_IsInvokePatternAvailablePropertyId,
                UIA_IsSelectionItemPatternAvailablePropertyId,
            ]
            .iter()
            .any(|id| {
                node.GetCachedPropertyValue(*id)
                    .ok()
                    .and_then(|v| bool::try_from(&v).ok())
                    == Some(true)
            });
        let rect = node.CachedBoundingRectangle()?;
        let candidate = Candidate {
            role,
            name: node.CachedName()?.to_string(),
            rect: [rect.left, rect.top, rect.right, rect.bottom],
            focused: node.CachedHasKeyboardFocus()?.as_bool(),
            interactive,
        };
        if let Some(mark) = candidate.visible(area, clip, &belongs_to_window) {
            marks.push(mark);
        }
    }
    Ok(finish(marks))
}

#[cfg(test)]
mod tests {
    use super::*;

    const AREA: [i32; 4] = [-1920, -100, 1920, 2160];
    const PAGE: [i32; 4] = [-1920, 0, 0, 2060];

    fn item(role: &'static str, name: &str, y: i32) -> Candidate {
        Candidate {
            role,
            name: name.into(),
            rect: [-1780, y, -1220, y + 22],
            interactive: true,
            focused: false,
        }
    }

    #[test]
    fn deep_lists_keep_identical_names_on_different_rows_and_long_subjects() {
        let subject = "Service request for the remote branch office, printer offline, ticket 9217";
        let mut marks = (0..60)
            .map(|i| {
                item("DataItem", subject, i * 26)
                    .visible(AREA, PAGE, |_, _| true)
                    .unwrap()
            })
            .collect::<Vec<_>>();
        marks.push(
            item("Link", subject, 0)
                .visible(AREA, PAGE, |_, _| true)
                .unwrap(),
        );
        let marks = finish(marks);
        assert_eq!(marks.len(), 60);
        assert_eq!(marks[59].id, 60);
        assert_eq!(marks[59].role, "DataItem");
        assert_eq!(marks[59].name, subject);
        assert_eq!((marks[59].abs_x, marks[59].abs_y), (-1500, 1545));
        assert_ne!(marks[0].abs_y, marks[1].abs_y);
    }

    #[test]
    fn covered_rows_browser_chrome_and_static_text_are_not_click_targets() {
        let visible = |x, y| x == -1500 && y > 110;
        for role in ["ListItem", "TreeItem", "DataItem", "Text"] {
            assert!(item(role, "Work", 90)
                .visible(AREA, PAGE, visible)
                .is_none());
            assert!(item(role, "Work", -60)
                .visible(AREA, PAGE, |_, _| true)
                .is_none());
            assert!(item(role, "Work", 100)
                .visible(AREA, PAGE, visible)
                .is_some());
        }
        let mut label = item("Text", "Content in a chat message", 120);
        label.interactive = false;
        assert!(label.visible(AREA, PAGE, visible).is_none());
        let code = item("ListItem", "Your verification code is 493802", 140)
            .visible(AREA, PAGE, visible)
            .unwrap();
        assert!(!code.name.contains("493802"));
        assert!(code.name.contains("[REDACTED"));
        assert_eq!(super::label(&"é".repeat(200), true).chars().count(), 180);
    }

    #[test]
    fn a_duplicate_past_the_output_limit_never_looks_unique() {
        let marks = (0..=MAX_MARKS)
            .map(|i| {
                let column = (i / 80) as i32;
                let mut row = item("TreeItem", "Same contact", (i % 80) as i32 * 24);
                row.rect[0] += 600 * column;
                row.rect[2] += 600 * column;
                row.visible(AREA, PAGE, |_, _| true).unwrap()
            })
            .collect();
        assert!(finish(marks).is_empty());
    }
}
