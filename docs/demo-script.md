# Demo script (3 minutes)

Slides: HypeMap pitch (Claude artifact, ask @xnabber for the link). Speaker notes are on every slide.

## Before you go on stage
- [ ] Deployed URL works on a phone (#1)
- [ ] A test is created with the real artist's 2–3 versions, **only 20–30 s each**, so the jury can finish fast
- [ ] QR code for the fan link is on the demo slide (#2)
- [ ] Dashboard of that test open in a second browser tab, zoomed to 125%
- [ ] `ANTHROPIC_API_KEY` set on the server; press "Regenerate" once so the notes are fresh
- [ ] Backup: `docs/backup-demo.mp4` on the laptop desktop, plus `npm run seed` ready locally

## Timing
| Time | Slide | Who | Say |
|---|---|---|---|
| 0:00 | Cover | P3 | One line: what HypeMap tells an artist |
| 0:15 | Problem | P3 | Labels test songs, indie artists guess |
| 0:35 | How it works | P2 | Upload → fans tap blind → attention map |
| 0:55 | **Live demo** | P2 | "Scan and listen." Give the jury about 60 s |
| 1:55 | Switch to the dashboard | P1 | Point at the fans counter going up, the winner, a drop zone; press **▶ Play best clip** |
| 2:20 | Real artist | P3 | Their numbers and the one surprise |
| 2:40 | Business | P1 | Free → Pro → labels |
| 2:55 | Close | all | "Release with data, not guesses." |

## If something breaks
- Wi-Fi down / jury can't load → play `docs/backup-demo.mp4`, then show the seeded dashboard locally
- Nobody taps → the seeded test already has 40 fans; switch to that dashboard
- AI notes slow → they fall back to rule-based notes automatically; don't wait on it
