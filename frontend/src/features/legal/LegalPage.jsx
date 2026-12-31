import { viewToPath } from "../../app/routing.jsx";
import { LEGAL } from "./copy.js";
import { LEGAL_UPDATED, OPERATOR } from "./operator.js";
import "./legal.css";

const LOCALES = { ru: "ru-RU", uz: "uz-Latn-UZ", en: "en-GB" };

/** The privacy policy or the account deletion page, open to anyone. */
export function LegalPage({ page, language, onOpen }) {
  const text = LEGAL[page][language] || LEGAL[page].ru;
  const other = page === "privacy" ? "accountDeletion" : "privacy";
  const updated = new Date(`${LEGAL_UPDATED}T00:00:00`).toLocaleDateString(LOCALES[language] || LOCALES.ru, { day: "numeric", month: "long", year: "numeric" });
  return (
    <article className="legal-page">
      <h1>{text.title}</h1>
      <p className="legal-lead">{text.lead}</p>
      {text.sections.map(({ id, title, text: body, items, ordered }) => {
        const List = ordered ? "ol" : "ul";
        return (
          <section key={id} id={id}>
            <h2>{title}</h2>
            {body && <p>{body}</p>}
            {items && <List>{items.map((item) => <li key={item}>{item}</li>)}</List>}
            {id === "steps" && <button type="button" className="primary-btn" onClick={() => onOpen("profile")}>{text.open}</button>}
          </section>
        );
      })}
      <section id="contact">
        <h2>{text.contact}</h2>
        <p>
          {OPERATOR.name || "UZStock"}{OPERATOR.address && <><br />{OPERATOR.address}</>}
          {OPERATOR.email && <><br /><a href={`mailto:${OPERATOR.email}`}>{OPERATOR.email}</a></>}
        </p>
      </section>
      <p className="legal-end">
        <LegalLink view={other} language={language} onOpen={onOpen}>{text.other}</LegalLink>
        <span>{text.updated}: {updated}</span>
      </p>
    </article>
  );
}

/** A real address to copy or open in a new tab; a plain click stays in the page. */
export function LegalLink({ view, language, onOpen, children }) {
  return (
    <a href={viewToPath(view, null, null, null, language)} onClick={(event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
      event.preventDefault();
      onOpen(view);
    }}>{children}</a>
  );
}
