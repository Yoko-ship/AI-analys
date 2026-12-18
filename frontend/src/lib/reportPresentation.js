const FORMS = {
  ru: { NSBU: "НСБУ", MSFO: "МСФО", Audition: "Аудиторское заключение" },
  uz: { NSBU: "NSBU", MSFO: "MHXS", Audition: "Auditor xulosasi" },
  en: { NSBU: "NAS", MSFO: "IFRS", Audition: "Auditor's report" },
};

export function reportFormLabel(form, language = "ru") {
  return (FORMS[language] || FORMS.ru)[form] || form || "";
}
