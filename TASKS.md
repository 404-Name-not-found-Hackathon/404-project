# Împărțirea task-urilor (3 persoane, 24h)

MVP-ul merge deja cap-coadă: artistul creează testul, fanii ascultă și apasă, dashboard-ul arată heatmap-ul. Mai jos e ce rămâne de făcut ca să câștigăm. Fiecare lucrează pe branch-ul lui și face PR-uri mici în `main`.

Fiecare rol are un issue pe GitHub, cu checklist: #1 @duxv, #2 @CatalinMnd, #3 @xnabber.

---

## P1 (@duxv, #1): Backend, date și deploy · branch `backend`
Fișiere: `server.js`, `lib/aggregate.js`, `test/`

- [ ] **Deploy din primele 2 ore** (Render / Railway / Fly.io) cu disc persistent pentru `data/`. Avem nevoie de un URL public ca să trimitem linkul la fani reali.
- [ ] Anti-spam: o singură sesiune per fan per test (cookie/localStorage id + verificare pe server)
- [ ] Endpoint de export CSV cu toate tap-urile (`/api/tests/:id/export.csv?key=`)
- [ ] Endpoint care decupează best clip-ul ca fișier audio descărcabil (sau se face în browser, vezi P3)
- [ ] Teste în plus pentru `aggregate.js` (cazuri: fără durată, un singur fan, tap-uri după final)
- [ ] (opțional) SQLite în loc de `db.json` dacă rămâne timp. Nu e obligatoriu pentru demo.

## P2 (@CatalinMnd, #2): Experiența fanului (mobil) · branch `fan-ux`
Fișiere: `public/listen.*`, `public/index.html`, `public/create.js`, `public/style.css`

- [ ] Testat pe **iPhone Safari + Android Chrome** (autoplay, tap-uri rapide, ecran blocat)
- [ ] Waveform animat al piesei în timpul ascultării (Web Audio API `decodeAudioData`)
- [ ] Animații la tap (particule 🔥 / 💤), feedback haptic
- [ ] Ecran final: „Ești printre primii X fani care au auzit piesa”, plus share pe Instagram Story
- [ ] **Cod QR** pentru linkul fanilor, afișat pe dashboard. La demo, juriul scanează și participă live!
- [ ] Pagina de creare: drag & drop pentru fișiere audio, progres la upload

## P3 (@xnabber, #3): Dashboard, AI și pitch · branch `dashboard`
Fișiere: `public/dashboard.*`, `docs/`

- [ ] **Insight-uri cu AI**: trimitem rezultatele (`/results`) la un LLM și primim 3 recomandări concrete în limbaj de producător („scurtează intro-ul cu 8 secunde, refrenul din B e hook-ul”)
- [ ] Buton „Descarcă clipul pentru TikTok” (decupare în browser cu Web Audio + export WAV)
- [ ] Mod de comparație: toate versiunile suprapuse pe un singur grafic
- [ ] Dashboard live pentru demo: graficele se actualizează în timp real când votează juriul
- [ ] **Pitch** (3 min) + scenariu de demo + video de backup
- [ ] Găsiți un artist real (prieten, cunoscut) cu 2–3 variante ale unei piese și strângeți 20–30 de ascultări reale înainte de prezentare

---

## Program orientativ
| Ora | Ce |
|---|---|
| 0–1 | Toți: rulați local (`npm start`, `npm run seed`), citiți codul |
| 1–3 | P1 face deploy-ul, P2 și P3 pornesc pe branch-urile lor |
| 3 | **Checkpoint 1**: link public funcțional, trimis la primii fani reali |
| 3–14 | Lucru pe task-uri, merge în `main` cel puțin la 3 ore |
| 14 | **Checkpoint 2**: feature freeze pentru lucruri noi |
| 14–20 | Bug-uri, polish, date reale, pitch |
| 20–22 | Repetiție demo de 2 ori + video de backup |
| 22–24 | Buffer |

## Scenariu demo (idee)
1. Problema: „Artiștii independenți lansează pe ghicite.” (15s)
2. Juriul scanează QR-ul și ascultă 20s din 2 versiuni pe telefon (60s)
3. Dashboard-ul se actualizează live pe proiector, apare câștigătorul și clipul recomandat (45s)
4. Arătăm datele reale de la artistul cu care am testat (30s)
5. Business: freemium pentru artiști, plan plătit pentru labeluri și manageri (30s)
