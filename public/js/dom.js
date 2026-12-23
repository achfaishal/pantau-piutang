export function element(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(options)) {
    if (key === "className") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value !== false && value !== null && value !== undefined) node.setAttribute(key, value === true ? "" : String(value));
  }
  node.append(...(Array.isArray(children) ? children : [children]).filter(Boolean));
  return node;
}

export function clear(node, ...children) {
  node.replaceChildren(...children.filter(Boolean));
  return node;
}

export function option(value, label) {
  return element("option", { value, text: label });
}
