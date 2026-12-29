# KL Subject Code Replacer — Academic Timetable & Attendance Extension

A **Manifest V3 Chrome Extension** for KL University ERP (`newerp.kluniversity.in` and `erp.kluniversity.in`) that replaces raw course codes with human-readable subject and faculty names, adds session badges and LTPS breakdowns, surfaces attendance percentage insights, and displays a live schedule bar.

---

## Key Features

- **Automatic Subject & Faculty Mapping**: Uses `subject_codes.json` to translate cryptic course codes on KL ERP pages into clear subject titles and faculty names.
- **Live Schedule Bar & Session Badges**: Highlights active/upcoming classes and LTPS (Lecture/Tutorial/Practical/Skill) breakdowns directly inside the ERP DOM.
- **Attendance Percentage Insights**: Syncs attendance automatically while signed in to the ERP, caches it locally, and displays attendance status indicators on the timetable. The extension popup can also refresh attendance from any KL ERP page.
- **Extension Popup (`popup.html` + `popup.js`)**: Quick-access control panel backed by `chrome.storage` and `chrome.tabs`.

---

## System Architecture

```mermaid
flowchart LR
    ERP["KL University ERP<br/>(newerp / erp.kluniversity.in)"] <-->|"DOM injection (document_idle)"| CS["content.js"]
    DICT["subject_codes.json<br/>(web_accessible_resources)"] --> CS
    CS <-->|"chrome.storage"| STORE[("Chrome Storage")]
    POP["popup.html + popup.js"] <-->|"chrome.storage & chrome.tabs"| STORE
    POP <-->|"Active tab messaging"| CS
```

---

## Project Structure

```text
Klu-Academic-time-table/
├── manifest.json       # Chrome Extension Manifest V3 config, permissions & host matches
├── content.js          # DOM parser, subject code replacer, LTPS & attendance insights
├── popup.html          # Extension popup UI
├── popup.js            # Popup state, toggles & Chrome storage sync
├── subject_codes.json  # Course code -> subject/faculty lookup table
├── README.md           # Documentation
└── icons/
    ├── icon16.png      # 16x16 toolbar icon
    ├── icon48.png      # 48x48 extension management icon
    └── icon128.png     # 128x128 store/detail icon
```

---

## Install & Run in Chrome

1. Clone or download this repository.
2. Open Chrome and navigate to `chrome://extensions/`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `Klu-Academic-time-table` folder.
5. Open `https://newerp.kluniversity.in/` or `https://erp.kluniversity.in/` to see subject names, LTPS badges, and attendance insights automatically.
