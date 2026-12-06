import dayjs from "dayjs"
import "dayjs/locale/cs"
import "dayjs/locale/en"
import "dayjs/locale/zh-cn"
import localizedFormat from "dayjs/plugin/localizedFormat"
import relativeTime from "dayjs/plugin/relativeTime"
import i18n from "i18next"
import LanguageDetector from "i18next-browser-languagedetector"
import { initReactI18next } from "react-i18next"

import { chatActions } from "./chat-actions"
import cs from "./locales/cs.json"
import en from "./locales/en.json"
import zh from "./locales/zh.json"

dayjs.extend(relativeTime)
dayjs.extend(localizedFormat)

i18n
  // detect user language
  // learn more: https://github.com/i18next/i18next-browser-languageDetector
  .use(LanguageDetector)
  // pass the i18n instance to react-i18next.
  .use(initReactI18next)
  // init i18next
  // for all options read: https://www.i18next.com/overview/configuration-options
  .init({
    resources: {
      en: {
        translation: { ...en, chatActions: chatActions.en },
      },
      zh: {
        translation: { ...zh, chatActions: chatActions.zh },
      },
      cs: {
        translation: { ...cs, chatActions: chatActions.cs },
      },
    },
    fallbackLng: "en",
    supportedLngs: ["en", "zh", "cs"],
    nonExplicitSupportedLngs: true,
    debug: false,

    interpolation: {
      escapeValue: false, // not needed for react as it escapes by default
    },
  })

function syncLocale(lng: string) {
  document.documentElement.lang = lng
  if (lng.startsWith("zh")) {
    dayjs.locale("zh-cn")
  } else if (lng.startsWith("cs")) {
    dayjs.locale("cs")
  } else {
    dayjs.locale("en")
  }
}

syncLocale(i18n.resolvedLanguage || i18n.language || "en")
i18n.on("languageChanged", syncLocale)

export default i18n
