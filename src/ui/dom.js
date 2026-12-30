export function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}
export function button(label, action, className = "quiet") {
  const el = node("button", label, className);
  el.type = "button";
  el.onclick = action;
  return el;
}
export function choice(values, value, change, label) {
  const el = node("select");
  el.setAttribute("aria-label", label);
  for (const [id, name] of values) el.append(new Option(name, id));
  el.value = value;
  el.onchange = () => change(el.value);
  return el;
}
