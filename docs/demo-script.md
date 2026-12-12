# Demo script (3 minutes)

Slides: “HypeMap pitch” (Claude artifact, ask @xnabber for the link), 11 slides. Speaker notes are on every slide.

## The story in one line
Artists release blind. HypeMap lets fans hear previews first, tells the artist **where** they fall in love (taps), **why** (ratings, comments) and **whether it’s real** (statistics). Same idea for concerts.

## Before you go on stage
- [ ] Deployed URL works on a phone over mobile data (#9)
- [ ] A test with the real artist’s versions, **20–30 s each**, so the jury finishes in about 60 s (#10)
- [ ] QR code for that test’s fan link on the demo slide and on the dashboard (#9)
- [ ] Dashboard of that test open in a second browser tab, zoomed to 125%
- [ ] `ANTHROPIC_API_KEY` set on the server; press “Regenerate” once so the notes say **by Claude**
- [ ] Real artist slide filled in, prices set (#11)
- [ ] If accounts are merged (#13–#15): demo artist logged in on the studio, `fan@demo.hm` logged in on a phone
- [ ] Backup: `docs/backup-demo.mp4` on the laptop, plus `npm start` + `npm run seed` ready locally

## Timing
| Time | Slide | Who | Say |
|---|---|---|---|
| 0:00 | 1 Cover | P3 | One line: what HypeMap tells an artist |
| 0:10 | 2 Problem | P3 | Labels test songs, indie artists guess |
| 0:25 | 3 How it works | P2 | Upload → fans tap, comment, rate, blind → the map |
| 0:40 | 4 **Live demo** | P2 | “Scan and listen.” Give the jury about 60 s. Ratings are optional, tell them they can skip |
| 1:40 | switch to the dashboard | P1 | Fans counter going up, the winner, a drop zone, **▶ Play best clip** |
| 2:00 | 5 What the artist gets | P1 | Only if the live dashboard didn’t show it; otherwise skip |
| 2:05 | 6 Statistics | P1 | “We only call a winner when it’s significant.” |
| 2:15 | 7 Followers + expiring previews | P2 | “Only the first 50 fans hear it, then it locks.” |
| 2:25 | 8 Real artist | P3 | Their numbers and the one surprise |
| 2:40 | 9 HypeMap Live | P3 | One sentence: the same, for concerts |
| 2:47 | 10 Business | P1 | Free → Pro → labels and venues |
| 2:55 | 11 Close | all | “Release with data, not guesses.” |

Slides 5–9 are 10–15 s each: one sentence, then move on. Rehearse with a timer; if you're over, cut slide 5 first, then slide 9.

## If something breaks
- Wi-Fi down / jury can’t load → play `docs/backup-demo.mp4`, then show the seeded dashboard locally
- Nobody taps → the seeded test already has 40 fans; switch to that dashboard
- AI notes slow → they fall back to rule-based notes automatically; don’t wait
- Accounts not merged in time → skip the studio, keep slide 7 as “what we’re shipping next”
