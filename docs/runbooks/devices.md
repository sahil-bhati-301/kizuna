# Try Kizuna on your phone and with other keyboards

A checklist of about 45 minutes (task O-16). Kizuna runs on your computer, and your phone opens it over your home Wi-Fi. Nothing goes to the internet, and you need no account.

Do this at home only. While the app runs this way, anyone in the same Wi-Fi can open it, and can also open the mailbox with the sign-in links. Do not use it in a café or at work. After Ctrl+C nobody can reach it any more.

First follow [local.md](local.md) up to `pnpm content:load`, and run its "After new code is merged" steps if the code is older.

For each step, tick the box if it happens as described. If not, write down the step, the phone and what you saw instead. A screenshot helps.

## 1. Connect the phone (10 minutes)

- [ ] Connect the computer and the phone to the same home Wi-Fi. A guest network does not work, and a VPN must be off on both.
- [ ] On Windows, open Settings, **Network & internet**, **Wi-Fi**, and the properties of your network. Choose **Private network**. With "Public network", Windows keeps your phone out.
- [ ] Start Docker Desktop. Stop an older `pnpm dev` with Ctrl+C. Then run in PowerShell:

  ```
  cd $HOME\kizuna
  pnpm db:up
  pnpm dev:phone
  ```

  It prints an address such as `http://192.168.1.20:3000`.

- [ ] Windows may ask whether Node.js may use the network. Tick **Private networks** only, and press **Allow access**.
- [ ] Type the address into the browser of your phone: Safari on an iPhone, Chrome on Android. The page "Sign in to Kizuna" opens. The first time takes a few seconds.
- [ ] Ask for a sign-in link with a made-up email address. Use a new one for each phone.
- [ ] On the phone, open the same address with `/dev/mailbox` at the end and press the button with your email address. You are signed in. No real email is sent.
- [ ] Pick a daily goal. You see Kizuna with five buttons at the bottom.

If the phone finds nothing, see "If something goes wrong" below.

## 2. A session on the phone (10 minutes)

- [ ] Press **Start studying**. A new kanji is drawn stroke by stroke. Nothing is cut off at the sides, and the page does not move sideways.
- [ ] Scroll the card. **Continue** stays at the bottom.
- [ ] Press **I already know this** on all five cards. The summary "Done for today" appears. This is a shortcut: words, with questions about their reading, come sooner.
- [ ] Press **Back to Home** and **Start studying** again. You get new words and new kanji.
- [ ] Answer a question with four choices. The buttons are easy to hit with your thumb.
- [ ] At a question with a text field, tap the field if the keyboard is not open yet. You still see the question, the field and **Check** above the keyboard, perhaps after a small scroll. The page does not zoom in.
- [ ] Turn the phone on its side and back. Your answer so far is still there.

## 3. The keyboard of the phone (10 minutes)

Do this at "How do you read this word?". For the Japanese keyboard, add one first: on an iPhone in Settings, General, Keyboard, Keyboards; on Android in the settings of your keyboard (Gboard), Languages. Do the steps for each phone you have.

With the English keyboard:

- [ ] Type the reading in English letters, such as `hito`. Kana appear while you type. On Android they may appear only when you press **Check**; that is fine.
- [ ] The phone does not change your letters into other words, and the first letter is not a capital.
- [ ] Delete a letter and type it again. The cursor stays where it was.
- [ ] Press **Check**, or the button at the bottom right of the keyboard. A right reading counts as right.

With the Japanese keyboard:

- [ ] Type the reading in kana. Nothing is doubled or lost while you type.
- [ ] Pick a suggestion of the keyboard. This alone does not send the answer.
- [ ] Press **Check**. A right reading counts as right.

At "What does this kanji mean?", with the English keyboard:

- [ ] Type the meaning. The letters stay as you typed them.

## 4. A closed tab and a lost network (5 minutes)

- [ ] In the middle of a session, answer a question and close the tab. Open the address again and go to Home. It offers **Continue**, and you are at the same place.
- [ ] In a session, turn on flight mode, and turn Wi-Fi off too if it stays on. Answer two questions. The page says that your answers are not saved yet and are kept on this device.
- [ ] Turn the network on again. The message goes away within half a minute.
- [ ] Switch to another app for a minute and come back. The session is as you left it.
- [ ] Finish the session. The summary counts every answer once.

## 5. The keyboard of the computer (10 minutes)

Open <http://localhost:3000> on the computer. Sign in there with another made-up address; the link is at <http://localhost:3000/dev/mailbox>. The link opens the address for the phone, which works on the computer too.

- [ ] Use the shortcut of part 2 to get words.
- [ ] Go through a session without the mouse: 1 to 4 picks an answer, Enter checks, the space bar continues.
- [ ] Press `?` outside a text field. The help opens, and Esc closes it.
- [ ] Type a reading in English letters. Kana appear. Ctrl+Z takes back the last step.
- [ ] If you have a Japanese keyboard in Windows (Settings, Time & language, Language & region), type a reading with it. The Enter that accepts a suggestion does not send the answer; the next Enter does.

## When you are done

Stop the app with Ctrl+C. Your answers on the phone and in the database are kept. The next time, `pnpm dev` is enough if you do not need the phone; it does not accept your phone.

Tell Claude in the project what did not work. Faults that only a real phone shows are expected here, and are planned next.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| The phone loads for a long time and finds nothing | Check the Wi-Fi of both, that the network is "Private", and the firewall: in Windows search for **Allow an app through Windows Firewall**, press **Change settings**, and tick **Private** for every line with Node.js. |
| Still nothing | `pnpm dev:phone` may have picked the wrong address. It lists the others: try `pnpm dev:phone` with one of them, such as `pnpm dev:phone 192.168.0.7`. Some routers also keep devices apart ("AP isolation" or "client isolation"). |
| `No home network found` | The computer is not connected to Wi-Fi or to your router. |
| The page opens, but signing in says that something went wrong | You opened it with `pnpm dev` running. Stop it and run `pnpm dev:phone`. |
| "Too many sign-in attempts" | Five links in ten minutes are the limit. Wait a few minutes. |
| The address worked yesterday, but not today | The router gave the computer a new one. Use the address that `pnpm dev:phone` prints now. You may have to sign in again. |
