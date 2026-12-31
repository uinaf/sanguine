function required<T extends HTMLElement>(selector: string) {
  const node = document.querySelector<T>(selector);

  if (!node) {
    throw new Error(`Missing ${selector}`);
  }

  return node;
}

const docs = required("main .docs");
const narrow = matchMedia("(max-width: 1000px)");

const menu = [...docs.querySelectorAll<HTMLAnchorElement>(".menu a")];
const page = menu.find((link) => link.pathname === location.pathname && !link.hash);

function markCurrent() {
  const section = menu.find(
    (link) => link.pathname === location.pathname && link.hash && link.hash === location.hash,
  );

  docs.querySelector(".menu [aria-current]")?.removeAttribute("aria-current");
  (section ?? page)?.setAttribute("aria-current", section ? "location" : "page");
}

markCurrent();

window.addEventListener("hashchange", markCurrent);

for (const panel of docs.querySelectorAll("details")) {
  const resize = () => {
    panel.open = !narrow.matches;
  };

  resize();
  narrow.addEventListener("change", resize);

  for (const link of panel.querySelectorAll("a")) {
    link.addEventListener("click", () => {
      if (narrow.matches) {
        panel.open = false;
      }
    });
  }

  panel.addEventListener("keydown", (event) => {
    if (narrow.matches && event.key === "Escape") {
      panel.open = false;
      panel.querySelector("summary")?.focus();
    }
  });
}

const trigger = required<HTMLButtonElement>("#search-docs");
const dialog = required<HTMLDialogElement>(".docs dialog");
const input = required<HTMLInputElement>(".docs dialog input");
const links = [...dialog.querySelectorAll("a")];
const status = required('.docs dialog [role="status"]');

const normalize = (text: string) => text.toLowerCase().replaceAll("’", "'");

function filter() {
  const words = normalize(input.value.trim()).split(/\s+/u);
  let count = 0;

  for (const link of links) {
    const text = normalize(`${link.textContent} ${link.dataset["keywords"] ?? ""}`);
    link.hidden = !words.every((word) => text.includes(word));

    if (!link.hidden) {
      count++;
    }
  }

  status.textContent = count ? `${count} ${count === 1 ? "result" : "results"}` : "No results";
}

function search() {
  input.value = "";
  filter();
  dialog.showModal();
  input.focus();
}

if (/Mac|iPhone|iPad/u.test(navigator.platform)) {
  required("#search-docs kbd").textContent = "⌘ K";
}

trigger.hidden = false;

trigger.addEventListener("click", search);

document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();

    if (!dialog.open) {
      search();
    }
  }
});

input.addEventListener("input", filter);

for (const link of links) {
  link.addEventListener("click", () => dialog.close());
}

dialog.addEventListener("keydown", (event) => {
  const visible = links.filter((link) => !link.hidden);

  if (event.key === "Enter" && event.target === input) {
    event.preventDefault();
    visible[0]?.click();
  }

  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const focused = dialog.querySelector<HTMLAnchorElement>("a:focus");
    const current = focused ? visible.indexOf(focused) : -1;
    const next = current + (event.key === "ArrowDown" ? 1 : -1);
    (visible[next] ?? input).focus();
  }
});

for (const button of docs.querySelectorAll<HTMLButtonElement>(".terminal button")) {
  const code = button.closest(".terminal")?.querySelector("code");

  if (!code) {
    throw new Error("Missing terminal commands");
  }

  button.hidden = false;

  const reset = () => {
    button.textContent = "Copy";
  };

  button.addEventListener("blur", reset);
  button.addEventListener("pointerleave", reset);
  button.addEventListener("click", () => {
    reset();

    const manual = () => {
      window.getSelection()?.selectAllChildren(code);
      button.textContent = "Copy manually";
    };

    if (!navigator.clipboard) {
      manual();

      return;
    }

    void navigator.clipboard.writeText(code.textContent).then(() => {
      button.textContent = "Copied";
    }, manual);
  });
}
