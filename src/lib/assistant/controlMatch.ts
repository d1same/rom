import type { UiElementMark } from "../../types/rom";

type Match = {
  mark: UiElementMark;
  requireApproval: boolean;
  position?: string;
};

const roleNames: Record<string, readonly string[]> = {
  Edit: ["text field", "text box", "textbox", "input field", "input", "field", "box", "edit"],
  ComboBox: ["combo box", "combobox", "drop down", "dropdown", "field", "box"],
  Button: ["button"], Link: ["link", "hyperlink"], Tab: ["tab"],
  MenuItem: ["menu item", "menuitem"], CheckBox: ["check box", "checkbox"],
  Radio: ["radio button", "radio"],
};
const ordinals = ["first", "second", "third", "fourth", "fifth"];

function clean(text: string) {
  return text.toLowerCase().trim().replace(/\s+/g, " ");
}

function labelText(text: string) {
  // Windows may append a menu shortcut and an ellipsis to the spoken label.
  return clean(text).replace(/\s*\((?:(?:ctrl|alt|shift|win)\+)+[a-z0-9]+\)$/, "")
    .replace(/(?:…|\.{3})$/, "").trim();
}

function unquote(text: string) {
  return text.replace(/^(?:"(.+)"|“(.+)”|'(.+)')$/, "$1$2$3");
}

function candidates(request: string, marks: readonly UiElementMark[]) {
  return marks.filter((mark) => {
    const label = labelText(mark.name);
    if (!label) return false;
    if (label === unquote(request)) return true;
    return roleNames[mark.role]?.some((role) => {
      if (!request.endsWith(" " + role)) return false;
      const stem = unquote(request.slice(0, -role.length - 1));
      return label === stem;
    });
  });
}

// A partial name is never a match. Resolve duplicate names only when the user
// supplies a position and re-evaluate that same request before sending input.
export function matchAccessibleControl(
  description: string,
  marks: readonly UiElementMark[],
  exactOnly = false,
): Match | { problem: string } | null {
  if (exactOnly) {
    const hits = marks.filter((mark) => mark.name === description);
    return hits.length === 1 ? { mark: hits[0], requireApproval: true } : null;
  }
  const full = clean(description);
  const request = full.replace(/^the /, "");
  const ordinal = /^(first|second|third|fourth|fifth|last) (.+)$/.exec(request);
  const hits = candidates(request, marks);
  if (full !== request) {
    for (const mark of marks) {
      if (labelText(mark.name) === full && !hits.includes(mark)) hits.push(mark);
    }
  }
  if (ordinal && !hits.length) {
    const ordered = candidates(ordinal[2], marks).sort((a, b) => a.absY - b.absY || a.absX - b.absX);
    const index = ordinal[1] === "last" ? ordered.length - 1 : ordinals.indexOf(ordinal[1]);
    if (!ordered[index] || ordered.some((m, i) => i && m.absY === ordered[i - 1].absY && m.absX === ordered[i - 1].absX)) {
      return { problem: "I can’t verify that position. Point at the control and say “click here”." };
    }
    return { mark: ordered[index], position: (index + 1) + " of " + ordered.length, requireApproval: true };
  }
  if (hits.length > 1) {
    return { problem: "I found " + hits.length + " matching controls. Say the name with “first” or “second”, counting from the top left, or point and say “click here”." };
  }
  if (!hits.length) return null;
  const mark = hits[0];
  const label = clean(mark.name);
  return { mark, requireApproval: label !== full && label !== request && label + " " + mark.role.toLowerCase() !== request };
}
