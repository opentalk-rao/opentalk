# OpenTalk Website

Email OTP se login, @username pehchan, bina SIM/number ke chat.
Ye asli multi-user website hai — koi fake/demo user nahi hai.

**Stack:** Node 24, Express, Socket.IO, built-in `node:sqlite`, vanilla JS frontend (koi build step nahi).

## Local me chalao

```bash
cd opentalk-website
npm install
cp .env.example .env   # phir .env me RESEND_API_KEY daalo
npm start
```

Browser me kholo: http://localhost:3000

Test chalao:

```bash
npm test
```

## Env vars

| Naam | Kaam |
|---|---|
| `RESEND_API_KEY` | Resend API key. Bina iske OTP email nahi jayega, app imaandaari se error dikhayega. |
| `OTP_FROM` | Bhejne wala naam/address. Domain verify hone tak `OpenTalk <onboarding@resend.dev>` rakho. |
| `SESSION_SECRET` | Lambi random string. OTP hash aur session suraksha ke liye. |
| `SUPPORT_EMAIL` | Privacy/Terms page par dikhne wala sampark email. |
| `DB_PATH` | SQLite file ka rasta. Default `./data/opentalk.db`. |
| `NODE_ENV` | `production` rakho asal website par (secure cookie ke liye). |
| `PORT` | Render khud deta hai. Local par default 3000. |

## Render par free deploy

1. Is folder ko GitHub repo me daalo (`.env` kabhi mat daalna, `.gitignore` me hai).
2. [render.com](https://render.com) par free account banao.
3. **New → Blueprint** chuno aur repo jodo — `render.yaml` khud padh lega.
   Ya **New → Web Service** karke: Build `npm install`, Start `node server.js`, Plan **Free**.
4. Environment me ye daalo:
   - `RESEND_API_KEY` = apni Resend key (chat/git me kabhi mat bhejna)
   - `OTP_FROM` = `OpenTalk <onboarding@resend.dev>`
   - `SESSION_SECRET` = koi lambi random string
   - `NODE_ENV` = `production`
   - `SUPPORT_EMAIL` = apna sampark email
5. Deploy hone par link milega, jaisa `https://opentalk.onrender.com` — yahi link doston ko bhejo.

## Domain + sabke email par OTP

Abhi OTP sirf Resend account owner ke email par jata hai, kyunki bhejne wala address test wala hai.
Sabke email par bhejne ke liye:

1. Ek domain kharido (jaise `opentalkapp.in` — pehle kharcha aur uplabdhata check karo).
2. Resend dashboard → **Domains → Add Domain** me domain daalo.
3. Resend jo DNS record de (SPF, DKIM, DMARC), wo domain wali website par lagao.
4. Domain verified hote hi Render par `OTP_FROM` badal do: `OpenTalk <otp@tumhara-domain>`.
5. Chaaho to wahi domain Render par bhi jodo (**Settings → Custom Domains**), taaki website bhi usi naam se khule.

## Jaani hui seemaen (sach baat)

- **Free server sota hai:** Render free par 15 minute khaali rehne ke baad server so jata hai. Pehli baar khulne me lagbhag 1 minute lag sakta hai.
- **Database ud sakta hai:** Render free disk ephemeral hai — deploy/restart par SQLite file mit sakti hai, matlab account/chat kho sakte hain. Asli launch se pehle Postgres (jaise Supabase/Neon free) par jaana hoga. DB layer `server.js` me alag rakha hai taaki badlav aasan ho.
- **OTP seema:** Domain verify hone tak OTP sirf owner email par jayega. Resend free plan me roz/mahine ki email seema bhi hai.
- **Encryption:** Messages abhi end-to-end encrypted nahi hain. Privacy Policy me ye saaf likha hai.
- **Calls:** Voice/video call abhi nahi hai. Calls tab imaandaari se "jald aa raha hai" dikhata hai.
- **Photo/voice note:** Abhi sirf text message, group aur status hai.

## Suraksha me kya laga hai

- OTP sirf salted hash me save, 5 minute expiry, 30 second resend rukawat, 5 galat try par lock.
- Session token hash me save, cookie httpOnly + production me Secure.
- Har chat sirf uske members padh/bhej sakte hain (server par check).
- Block/report, privacy setting (last seen, read receipts), asal account deletion.
- Helmet headers, rate limit, input validation, XSS-safe rendering.
- Koi secret code me nahi hai. Key sirf env var se aati hai.

## Admin Panel

- Alag page: `/admin` — sirf `ADMIN_EMAIL` (default `museai.indian@gmail.com`) wale account ko khulta hai. Pehle app me usi email se OTP login karo, phir `/admin` kholo. You tab me bhi admin ko "Admin Panel kholo" button dikhta hai.
- Dashboard (users, chats, messages, calls, reports, feedback), Users (blue tick do/hatao, suspend, delete), Reports (resolve/dismiss), Feedback (padho, chat me reply, resolve), Announcement (sabko banner), Audit log.
- Suspend user ka login/chat/call/status band ho jata hai. Har admin action audit log me record hota hai.
