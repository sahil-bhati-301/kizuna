# Run Kizuna on your own computer

No accounts needed, and nothing here costs money. These steps are for Windows, in PowerShell. macOS and Linux use the same `pnpm` commands.

## Install once

Open PowerShell and run:

```
winget install Git.Git
winget install OpenJS.NodeJS.22
winget install Docker.DockerDesktop
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

- If you already have Git, Docker Desktop, or Node 22 or newer, skip that line.
- The last line lets PowerShell run tools such as `pnpm`. Answer `Y`.
- Docker Desktop runs the database. It may ask to turn on WSL and restart the computer: say yes. You never need to open WSL yourself.

Restart the computer if asked, start Docker Desktop, and wait until it says the engine is running. Then open a **new** PowerShell window:

```
npm install -g pnpm@10.28.0
cd $HOME
git clone https://github.com/sahil-bhati-301/kizuna
cd kizuna
pnpm install
pnpm db:up
pnpm db:migrate
pnpm content:load
```

`content:load` builds the kanji data, puts it in the database, and writes the files with kanji details (such as strokes) that the website loads. It takes a minute or two.

## Each time

Start Docker Desktop, then in PowerShell:

```
cd $HOME\kizuna
pnpm db:up
pnpm dev
```

Open <http://localhost:3000>. Ask for a sign-in link with any email address, even a made-up one. No email is sent: open <http://localhost:3000/dev/mailbox> and press the button with your address.

To open Kizuna on your phone, over your home Wi-Fi, use `pnpm dev:phone` instead of `pnpm dev`: see [devices.md](devices.md).

### Try a study session

1. Sign in, pick a daily goal, and press **Start studying** on Home or Study.
2. Read the card of a new kanji: see “Check the lesson screen” below. Press **Continue** (or the space bar).
3. Pick its meaning (or press 1 to 4), then type it and press Enter.
4. At the end, the summary says when each kanji comes back. Until then **Start studying** offers other kanji, up to five new ones a day, or says when the next review is.
5. If you know a new kanji already, press **I already know this** on its card. Its questions leave the session, and the app asks you about it once, about two weeks later. It does not count towards the five new ones a day.
6. A few days later, once you remember the kanji of a common word, the word joins your sessions with a card of its own.

### Check typing, help and “Why this?”

Questions about the reading of a word come once words join your sessions (step 6 above).

1. Type a reading in English letters, such as `nihonjin`. Kana appear as you type; an n at the end stays an n until you press **Check**.
2. Put the cursor in the middle and correct something. The cursor stays where you type, and Ctrl+Z takes back your last step.
3. If you have a Japanese keyboard, type the same word with it. The Enter that accepts a suggestion must not send the answer.
4. Press **Help**, or the `?` key outside a text field. Close it with Esc: you are back where you were.
5. After an answer, press **Why this?**. Does the sentence make sense?

### Check that no answer gets lost

1. Start a session and answer two or three questions, one of them wrong.
2. Turn off the network. On your own computer the website itself runs there, so turning off Wi-Fi is not enough: press F12, open the **Network** tab and pick **Offline** in the list that says "No throttling".
3. Answer two more questions. The page says that your answers are not saved yet, and that they are kept on this device.
4. Close the tab, open a new one, and go to <http://localhost:3000/home>. (A new tab is online again.)
5. Home says how many questions are left. Press **Continue**: you are at the same place, and the question you missed still comes back.
6. Finish the session. The summary counts every answer once, and Home shows **Start studying** again.

### Check the lesson screen

Do this for the kanji of lessons 1 to 3. At five new kanji a day this takes a few days; the card says which lesson it is.

1. The kanji is drawn once by itself, stroke by stroke. Is the order right, and the speed pleasant?
2. Press **Play again**, then **Next stroke** a few times. Each press adds one stroke, with its number.
3. Look at the parts at the end of the card. School kanji have a name, other shapes have none yet. A part that is no character of its own shows as dark strokes inside the pale kanji.
4. Turn on “reduce motion” (Windows: Settings, Accessibility, Visual effects, Animation effects off) and reload the page. The next card shows the finished kanji with stroke numbers, and nothing moves by itself.
5. Note anything that looks wrong, with the kanji.

No strokes and no parts on any card means that the files are missing: run `pnpm content:load` and reload the page.

### See the details of a kanji

While signed in, open <http://localhost:3000/dev/kanji/休>, with any school kanji at the end. It shows the strokes and parts that the browser has loaded and kept. This plain test page exists only on your own computer; learners see the details on the lesson screen.

Stop the app with Ctrl+C. Stop the database with `pnpm db:down`; your data is kept.

## After new code is merged

```
git pull
pnpm install
pnpm db:migrate
pnpm content:load
```

`content:load` is safe to repeat: when the kanji data has not changed, the database stays as it is and the same files are written again.

## If something goes wrong

| Message | What to do |
| --- | --- |
| `running scripts is disabled on this system` | Run the `Set-ExecutionPolicy` line above, then open a new window. |
| `pnpm` or `node` is not recognised | Open a new PowerShell window. |
| `cannot connect to the Docker daemon`, or a message about `dockerDesktopLinuxEngine` | Start Docker Desktop and wait until the engine is running. |
| `port is already allocated` or `password authentication failed` | Another PostgreSQL is using port 5432. Stop it in the Windows Services app, then run `pnpm db:up` again. |
| `No details` on the kanji test page | Sign in first. If it stays, run `pnpm content:load` again and reload the page. |
| `EADDRINUSE` | Port 3000 or 3001 is in use, often by an older `pnpm dev`. Close that window. |

## Limits

- Google sign-in needs `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`; without them the button shows an error.
- This set-up connects as the database owner, so row-level security is not exercised. The automated tests cover it.
- Real email, HTTPS and hosting can only be tested on staging (W15, docs/runbooks/staging.md).
- The `Windows` CI job runs these steps on Windows, except Docker, which it cannot run: it uses an installed PostgreSQL instead.
