# KL Subject Code Replacer – Chrome Extension (v3.2)

Transforms cryptic timetable cells on the **KL University ERP** (`newerp.kluniversity.in`) into clean, visually structured cards with color-coded session pills, classroom highlights, attendance bunk intelligence, LTPS breakdown, and a live timetable status bar.

## Features

### Part A: Class Card & Attendance Intelligence
- **Subject Name & Codes**: Every class card shows its course code and subject name; unknown codes remain visible with parsed class details.
- **Timetable-only display**: Cards, timetable styling, and the live summary bar activate only on pages containing the ERP weekly timetable grid; other ERP pages are left unchanged.
- **Session Badges**: Color-coded badges for Lecture, Tutorial, Practical, and Skilling + Room and Section pills.
- **Faculty Names**: When the timetable is open, automatically reads all paginated course/faculty rows from the signed-in ERP profile and matches by course, section, and LTPS component. The extension popup is available only on the timetable page.
- **Attendance Analysis**:
  - Live calculation using user-configured **Threshold** (default 75%).
  - **Safe Skips Alert**: e.g., "You can skip 3 classes" or "On the edge".
  - **Recovery Alert**: e.g., "Attend next 10 classes to reach 85%".
  - **What-If Lines**: Instant simulation ("If you bunk 1: 77.4% · If you attend 1: 81.2%") when attendance data is available.
  - Missing attendance is shown as **No attendance data** without guessed counts or percentages.
  - Attendance refreshes from the ERP session in the background when a timetable is formatted. The popup can refresh all four terms for the selected academic year and choose which term to display.
  - Results are stored locally by academic year and semester with per-term update times. Failed or expired-session refreshes keep cached rows and mark them as old; the extension does not send attendance data outside the ERP.
  - **Status Colors**: Strict three-tier status (Green = Safe, Yellow = within 5% above threshold, Red = below threshold).
- **LTPS Badges & Structure**:
  - `[L] [T] [P] [S]` badges highlighting the current card's session type.
  - Multi-component breakdown row (e.g., `L 90.0% | P 80.0% · Total 86.7%`).
  - LTPS details are collapsed by default and expand from the breakdown control or an LTPS pill.
  - Credit/hour structure display (e.g., `3-0-2-1`).

### Part B: Dark Summary Bar
One unified, responsive bar directly above the timetable:
- **Live Clock**: `TODAY Mon, 12 Oct | 10:42 AM` (updates every second).
- **ONGOING**: Pulsing green dot with ongoing class, room, time range, and countdown (`8 min left`).
- **NEXT**: Upcoming class room and live countdown (`in 18 min`).
- **FREE NOW**: Dynamic gap detection between sessions.
- **State Handling**: Automatic detection for "No more classes today" and weekend/holiday ("No classes today").
- **Bottom Progress Line**: Subtle gradient progress line showing current class progress.
- **Free Periods**: Empty, dash, and break cells use the same `Free` card without duration text.
- **Configured KLU Slots**: The schedule uses the authoritative 11-slot timetable below. ERP columns numbered 1-11 map to those slots; other ERP labels map by column order.
- **Breaks and Lunch**: The five breaks and three lunch windows use the configured times below. Choose a lunch phase per weekday in the popup, or leave `Auto` to show a phase only when exactly one phase is fully class-free.
- **Period Alignment**: Merged class cards require matching subject, type, room, and section, and only merge when their slot times are contiguous.
- **Overall Stats**: `OVERALL % | IN DANGER | BEST TO BUNK | THRESHOLD % | ↻ Refresh`.
- **Responsive & Overflow-proof**: Fluid wrapping inside a single dark container.

### Timetable Slots

| Slot | Time |
|---|---|
| 1 | 07:10-08:00 |
| 2 | 08:00-08:50 |
| 3 | 09:20-10:10 |
| 4 | 10:10-11:00 |
| 5 | 11:10-12:00 |
| 6 | 12:00-12:50 |
| 7 | 13:00-13:50 |
| 8 | 13:50-14:40 |
| 9 | 14:50-15:40 |
| 10 | 15:50-16:40 |
| 11 | 16:40-17:30 |

Breaks are 08:50-09:20, 11:00-11:10, 12:50-13:00, 14:40-14:50, and 15:40-15:50. Lunch phases are Phase 1 (12:00-13:00), Phase 2 (12:50-13:50), and Phase 3 (13:50-14:50).

### Attendance Refresh

The extension reads the attendance form action, method, hidden CSRF field, academic-year options, and semester options from the signed-in ERP response. It submits the form back to the same ERP origin, parses the returned HTML, and stores each semester separately in extension-local storage. The popup's **Refresh all semesters** button can be used to retry; the semester selector controls which cached term is used for timetable cards.

## Display Modes

1. **Name + Code**: Full subject title first, followed by course code and class details.
2. **Code + Name**: Subject code first, followed by the full title, badges, and attendance.

## How to Install

1. Download or clone this repository.
2. Open Chrome (or Edge/Brave) and navigate to \chrome://extensions/\.
3. Enable **Developer mode** toggle in the top-right corner.
4. Click **Load unpacked** in the top-left corner.
5. Select this project folder (the folder containing \manifest.json\).
6. Navigate to your timetable on [newerp.kluniversity.in](https://newerp.kluniversity.in/) to see your schedule formatted!
