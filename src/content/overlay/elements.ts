export function element<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className = "", text = "") {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function button(label: string, className: string, click: () => void) {
  const node = element("button", className, label);
  node.type = "button";
  node.addEventListener("click", click);
  return node;
}

const paths = {
  settings: "M10 3h4l.6 2.2 2 .9 2.1-1 2 3.5L19 10v4l1.7 1.4-2 3.5-2.1-1-2 .9L14 21h-4l-.6-2.2-2-.9-2.1 1-2-3.5L5 14v-4L3.3 8.6l2-3.5 2.1 1 2-.9z M15.3 12a3.3 3.3 0 1 1-6.6 0 3.3 3.3 0 0 1 6.6 0",
  more: "M5 12h.1m6.8 0h.1m6.8 0h.1",
  previous: "M12 20V4 M5 11l7-7 7 7",
  next: "M12 4v16 M5 13l7 7 7-7",
  open: "M14 4h6v6m0-6L10 14m0-9H5v14h14v-5",
  bookmark: "M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z",
  feedback: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M6 6l12 12",
  tick: "m5 13 4 4L19 7",
  lock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v2"
};

export function icon(name: keyof typeof paths) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", paths[name]);
  path.setAttribute("stroke-width", name === "more" ? "3.5" : "1.8");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.append(path);
  return svg;
}

export function iconButton(name: keyof typeof paths, title: string, click: () => void) {
  const node = button("", "icon", click);
  node.title = title;
  node.setAttribute("aria-label", title);
  node.append(icon(name));
  return node;
}

export function shortCount(value: number): string {
  return value > 99999 ? "99k+" : String(value);
}
