# Guida operativa SwarmShip (`$SSHIP`) — Da zero al lancio (Budget €50)

Questa guida ti accompagna passo passo fuori dal codice per pubblicare il repository su GitHub, configurare X e preparare il lancio mainnet in sicurezza con lo split **70/30** (`7000` BPS dev / `3000` BPS agenti).

---

## 1. Riepilogo budget (€50 totali)

| Voce | Importo | Note |
| :--- | :---: | :--- |
| SOL sul wallet operativo `AWboMT5AVm5gVAXngjsk5ECWFKxLo82YFzuajTi1XhNj` | **€30** | Gas, deploy madre `$SSHIP`, lanci figli controllati (`MAX_SOL_PER_LAUNCH=0.05`) |
| Crediti Gemini API (con hard cap `$0.50/giorno`) | **€10** | `gemini-3.5-flash-lite` + `gemini-4-hydrogen` bastano per settimane |
| Riserva / dominio opzionale (`.xyz` o `.fun`) | **€10** | Non obbligatorio all'inizio: la dashboard gira gratis in locale o su host free |
| GitHub, X Free Tier, Helius RPC Free, Pinata Free | **€0** | Tutti piani gratuiti ufficiali |

---

## 2. Email dedicata e GitHub

1. **Crea l'email dedicata** del progetto (es. su Gmail o Proton, es. `swarmship.dev@gmail.com`).
2. **Crea l'account GitHub** con quella email (es. username `swarmship-ai` o simile) e crea un **nuovo repository pubblico vuoto** chiamato `swarmship` (NON spuntare "Add README" o "Add .gitignore" perché esistono già in locale).
3. Copia l'URL HTTPS del repository (es. `https://github.com/TUO_USER/swarmship.git`).
4. Apri PowerShell nella cartella `C:\Users\oksan\.gemini\antigravity\scratch\swarmship` ed esegui lo script pronto:
   ```powershell
   .\scripts\setup-github.ps1
   ```
   Lo script ti chiede username Git, email dedicata e URL del repository, verifica che `.env` **non** sia tracciato, crea il primo commit e fa push su `origin main`.
   *(Nota: se GitHub chiede autenticazione, usa GitHub CLI `gh auth login` oppure un Personal Access Token).*

---

## 3. Secondo wallet Solana per il 70% delle fee

- Wallet operativo **già pronto**: `AWboMT5AVm5gVAXngjsk5ECWFKxLo82YFzuajTi1XhNj` (riceve il **30%**).
- Crea o scegli un **secondo wallet Solana personale** (es. su Phantom/Backpack) dove incassare il **70%** netto.
- Inserisci nel tuo `.env` locale:
  - `SWARMSHIP_DEV_FEE_PUBLIC_KEY=<indirizzo_pubblico_secondo_wallet>`
  - *(La chiave privata del secondo wallet non serve mai a SwarmShip!)*

---

## 4. Chiavi esterne (gratuite o con tetto di spesa)

1. **Gemini API Key** (`GEMINI_API_KEY`):
   - Vai su Google AI Studio, genera la chiave API, carica max **€10** e imposta un budget alert.
   - SwarmShip ha comunque un blocco nel codice (`DAILY_AI_BUDGET_USD=0.50`).
   - Lascia `ENABLE_IMAGE_GEN=false` all'inizio per generare mascotte SVG a costo **$0**.
2. **Helius RPC Free** (`SOLANA_RPC_URL`):
   - Registrati su helius.dev con l'email dedicata e copia l'endpoint Mainnet gratuito.
3. **Pinata IPFS Free** (`PINATA_JWT`):
   - Registrati su pinata.cloud e crea un JWT con permessi `pinFileToIPFS` e `pinJSONToIPFS`.
4. **Account X + X Developer Free Tier**:
   - Crea l'account X (es. `@SwarmShipAI`) con bio chiara + link GitHub + link al wallet `AWboMT5AVm5gVAXngjsk5ECWFKxLo82YFzuajTi1XhNj`.
   - Attiva il piano Free su developer.x.com, abilita i permessi **Read and write**, genera le 4 chiavi OAuth 1.0a (`X_API_KEY`, `X_API_SECRET`, `X_ACCESS_TOKEN`, `X_ACCESS_SECRET`).
   - I guardrails interni tengono i post entro `6/giorno` e `450/mese`.

---

## 5. Verifica in locale prima di passare in Mainnet

```powershell
Copy-Item .env.example .env
# Compila il tuo .env mantenendo DRY_RUN=true
npm install
npm run typecheck
npm test
npm run cycle:dry
npm run dashboard
```

Apri `http://127.0.0.1:3456` per verificare il Command Center live.

---

## 6. Checklist pre-lancio Mainnet

Prima di cambiare `DRY_RUN=false`:

- [ ] `.env` contiene `SWARMSHIP_DEV_FEE_PUBLIC_KEY` (diverso dal wallet agenti).
- [ ] `.env` contiene `SWARMSHIP_AGENT_PRIVATE_KEY` corrispondente **esattamente** a `AWboMT5AVm5gVAXngjsk5ECWFKxLo82YFzuajTi1XhNj` (il codice si blocca da solo se non coincide).
- [ ] Il wallet `AWboMT5AVm5gVAXngjsk5ECWFKxLo82YFzuajTi1XhNj` è stato caricato con circa €30 di SOL.
- [ ] Hai impostato `DEV_FEE_SHARE_BPS=7000` e `AGENT_FEE_SHARE_BPS=3000`.
- [ ] `TRADING_ENABLED=false` (nessun trading cieco nella v1).
- [ ] `MAX_CHILD_LAUNCHES_PER_DAY=1` e `FEE_CLAIM_MIN_SOL=0.05`.
- [ ] Repository GitHub pubblico online con CI verde e disclosure 70/30 nel README.
- [ ] Dopo il lancio del token madre `$SSHIP`, configura il Creator Fee Sharing on-chain su Pump.fun (`pfeecUb2rBoZQddahu8RPgtLKvmjSLKCJ3oWgDF347d`) e copia il mint in `SWARMSHIP_MOTHER_MINT`.

> **Nota onesta:** le creator fee dipendono esclusivamente dal volume di scambio generato dalla community. Non esistono rendimenti garantiti: monitora sempre la dashboard e mantieni il cap giornaliero AI basso finché le fee incassate non coprono ampiamente i costi.
