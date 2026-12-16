import { afterEach, describe, expect, it } from "vitest";
import { makeTableSortable } from "./rich-ui-card.ts";

function mount() {
  const table = document.createElement("table");
  const head = table.createTHead().insertRow();
  const amount = document.createElement("th");
  const label = document.createElement("strong");
  label.textContent = "数量";
  amount.append(label);
  const name = document.createElement("th");
  name.textContent = "名称";
  head.append(amount, name);
  const body = table.createTBody();
  const rows = [
    ["10", "alpha"],
    ["2", "charlie"],
    ["33", "bravo"],
  ].map(([count, text]) => {
    const row = body.insertRow();
    row.insertCell().textContent = count;
    row.insertCell().textContent = text;
    return row;
  });
  document.body.append(table);
  makeTableSortable(table);

  function check(order: number[], first: string | null, second: string | null = null) {
    expect(amount.getAttribute("aria-sort")).toBe(first);
    expect(name.getAttribute("aria-sort")).toBe(second);
    expect(body.rows).toHaveLength(rows.length);
    order.forEach((index, i) => expect(body.rows.item(i)).toBe(rows[index]));
  }

  return { table, amount, label, name, check };
}

function press(target: Element, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("makeTableSortable: header activation", () => {
  it("sorts once per Enter/Space, keeps focus and updates only the active table and column", () => {
    const { table, amount, name, check } = mount();
    const other = mount();
    makeTableSortable(table);
    expect(amount.tabIndex).toBe(0);
    expect(name.tabIndex).toBe(0);
    amount.focus();
    expect(press(amount, "Enter")).toBe(true);
    check([1, 0, 2], "ascending");
    expect(press(amount, " ")).toBe(true);
    check([2, 0, 1], "descending");
    expect(document.activeElement).toBe(amount);

    name.focus();
    expect(press(name, " ")).toBe(true);
    check([0, 2, 1], null, "ascending");
    expect(press(name, "Enter")).toBe(true);
    check([1, 2, 0], null, "descending");
    expect(document.activeElement).toBe(name);
    other.check([0, 1, 2], null);
  });

  it("keeps direct and formatted label clicks, ignoring interactive ancestors outside the cell", () => {
    const { table, amount, label, check } = mount();
    table.tabIndex = -1;
    label.click();
    check([1, 0, 2], "ascending");
    amount.click();
    check([2, 0, 1], "descending");
  });

  it("leaves other keys alone", () => {
    const { amount, check } = mount();
    expect(press(amount, "ArrowDown")).toBe(false);
    check([0, 1, 2], null);
  });

  it("keeps the current sort when a parent already handled the click", () => {
    const { table, label, name, check } = mount();
    name.click();
    table.addEventListener("click", (event) => event.preventDefault(), true);
    label.click();
    check([0, 2, 1], null, "ascending");
  });

  for (const key of ["Enter", " "]) {
    const title = key === " " ? "Space" : key;
    it(`leaves already handled ${title} alone`, () => {
      const { table, amount, name, check } = mount();
      name.click();
      table.addEventListener("keydown", (event) => event.preventDefault(), true);
      expect(press(amount, key)).toBe(true);
      check([0, 2, 1], null, "ascending");
    });

    it.each([{ isComposing: true }, { keyCode: 229 }])(
      `does not consume ${title} during composition: %o`,
      (init) => {
        const { amount, check } = mount();
        amount.focus();
        expect(press(amount, key, init)).toBe(false);
        check([0, 1, 2], null);
        expect(document.activeElement).toBe(amount);
      },
    );

    it(`lets an embedded button own ${title} and its subsequent click`, () => {
      const { amount, check } = mount();
      const button = document.createElement("button");
      button.type = "button";
      const icon = document.createElement("span");
      button.append(icon);
      amount.append(button);
      let clicks = 0;
      button.addEventListener("click", () => clicks++);
      button.focus();
      expect(press(button, key)).toBe(false);
      icon.click();
      expect(clicks).toBe(1);
      expect(document.activeElement).toBe(button);
      check([0, 1, 2], null);
    });
  }

  it.each(["button", "link", "checkbox"])("ignores clicks inside a nested %s role", (role) => {
    const { amount, check } = mount();
    const control = document.createElement("span");
    control.setAttribute("role", role);
    const icon = document.createElement("i");
    control.append(icon);
    amount.append(control);
    icon.click();
    check([0, 1, 2], null);
  });

  it("does not sort when an embedded checkbox is toggled by its label", () => {
    const { amount, check } = mount();
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    label.append(box);
    amount.append(label);
    label.click();
    expect(box.checked).toBe(true);
    check([0, 1, 2], null);
  });

  it.each(["tabindex", "contenteditable"])(
    "respects a nested %s owner even if it removes the clicked icon",
    (attribute) => {
      const { amount, check } = mount();
      const owner = document.createElement("span");
      owner.setAttribute(attribute, attribute === "tabindex" ? "-1" : "true");
      const icon = document.createElement("i");
      owner.append(icon);
      amount.append(owner);
      owner.addEventListener("click", () => icon.remove());
      icon.click();
      check([0, 1, 2], null);
    },
  );
});
