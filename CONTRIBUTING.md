# Cum lucrăm (pentru echipă)

Regulile complete sunt în **[CLAUDE.md](CLAUDE.md)**: le citește și Claude-ul fiecăruia, automat. Aici e doar setup-ul.

## Prima dată
1. Clonează repo-ul: `git clone https://github.com/404-Name-not-found-Hackathon/404-project.git`
2. Rulează: `npm start`, apoi în alt terminal `npm run seed`. Deschide linkurile afișate.
3. Verifică testele: `npm test`.

## Claude pe repo
- **Claude Code (terminal):** în folderul proiectului rulează `claude`. Citește singur `CLAUDE.md`.
- **claude.ai:** Settings → Connectors → GitHub → conectează-ți contul, apoi în chat **+ → Add from GitHub** și alege `404-project`. Organizația are deja aplicația Claude instalată.
- Spune-i lui Claude la ce issue lucrezi, de exemplu: „Lucrez la #14, citește CLAUDE.md și spec-ul din docs/”.

## GitHub Copilot (VS Code)
Copilot citește automat `.github/copilot-instructions.md` din repo, unde sunt regulile proiectului. Nu trebuie conectat nimic în plus.

1. **Instalează** extensiile *GitHub Copilot* și *GitHub Copilot Chat* în VS Code, apoi loghează-te cu contul GitHub (stânga jos → Accounts → Sign in with GitHub).
2. **Deschide folderul clonat** (File → Open Folder → `404-project`), nu fișiere separate. Altfel Copilot nu vede instrucțiunile.
3. **Verifică:** Settings → caută `instruction files` → *Use Instruction Files* trebuie să fie bifat (de obicei e activ implicit). În Copilot Chat, la un răspuns, apare `copilot-instructions.md` în lista **References**.
4. **În Copilot Chat** folosește modul **Agent** (meniul de lângă câmpul de scris) ca să poată edita mai multe fișiere și rula comenzi. Exemplu: „Citește docs/accounts-spec.md și issue-ul #14. Fă pagina /feed mobile-first, cu date MOCK după spec.”
5. Issue-urile le citești pe github.com sau în VS Code cu extensia *GitHub Pull Requests*: acolo vezi și creezi PR-uri fără să ieși din editor.
6. Copilot nu dă push singur: tu faci `git push` și deschizi PR-ul, ca mai jos.

## Fluxul pentru fiecare task
1. Iei un issue asignat ție (vezi [Issues](https://github.com/404-Name-not-found-Hackathon/404-project/issues)).
2. `git fetch && git checkout -b nume-scurt origin/main`
3. Lucrezi, rulezi `npm test` și verifici pe lățime de telefon (390px).
4. `git merge origin/main`, rezolvi conflictele, apoi `git push -u origin nume-scurt`.
5. Deschizi PR cu `Part of #N` sau `Closes #N` și bifezi în issue ce ai terminat.
6. Altcineva din echipă dă merge. Nu dăm push direct în `main`.

## Reguli pe GitHub (setate în repo)
- `main` e protejat: intră cod **doar prin PR**. Push direct, force push și ștergerea lui `main` sunt blocate.
- PR-ul se poate da merge doar când verificarea **CI / test** e verde. Ea rulează singură la fiecare push în PR: verifică sintaxa, rulează `npm test`, pornește serverul și deschide paginile principale. Dacă e roșie, apeși pe „Details” ca să vezi de ce.
- Nu e obligatoriu un approve, ca să nu ne blocăm unii pe alții la hackathon. GitHub cere totuși automat review de la cel care se ocupă de fișierele atinse (vezi `.github/CODEOWNERS`).
- Merge-ul se face doar cu **Squash and merge**: un commit pe PR în `main`. Branch-ul se șterge singur după merge.
- Dacă PR-ul rămâne în urmă față de `main`, apeși **Update branch** din PR.
- În caz de urgență la demo, adminii pot da merge unui PR și cu CI roșu (bypass). Push direct în `main` rămâne blocat oricum.
- Nu puneți chei sau parole în cod: GitHub blochează push-ul dacă găsește o cheie (secret scanning).
- Regula pentru `main` e salvată în `.github/rulesets/protect-main.json`. O poți reimporta din Settings → Rules → Rulesets → New ruleset → Import a ruleset.

## Cine ce face
| Persoană | Zonă |
|---|---|
| @duxv | backend, date, deploy, autentificare |
| @CatalinMnd | paginile fanilor, design, responsive |
| @xnabber | dashboard artist, studio artist, pitch |
