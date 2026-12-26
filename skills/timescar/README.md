# Times Car by chat

Ask your agent in English to find a car in Japan, compare available times and book your choice after you confirm the details.

<img src="assets/how-it-works.png" width="540" alt="An example in T3 Code. I ask for a small car near Shinjuku on Sunday from 9 am to 1 pm. The skill checks Times Car from my Linux server. I choose the Yaris, confirm the details and the agent verifies the booking in my reservation list.">

## Get started

Run this on the Linux machine where your agent can execute commands. A laptop works. The home server in the diagram lets me ask remotely. Native macOS is untested.

```sh
npx skills add clins1994/worthwhile-skills --skill timescar
```

You’ll need Node.js with `npx` for installation and Python 3.9+ for the bundled CLI. You can search the public station directory right away. For live availability and reservations, use your own Times Car account and choose a browser.

- **Manual sign-in** — Open [Ardia](https://ardia.dev/docs/install), enable browser control and sign in on the [Times Car member page](https://share.timescar.jp/view/member/mypage.jsp). Ask your agent to use Ardia.
- **Automatic sign-in** — The default [Agent Browser](https://github.com/vercel-labs/agent-browser) setup needs sandboxed Chrome and an encrypted GPG entry. Follow the [session setup](SKILL.md#session-handling) on a trusted machine.

Keep your password and cookies out of chat. The agent can use your signed-in session, so only grant access to an agent you trust.

## Try it

> Use Times Car with Ardia. Find a small automatic near Shinjuku for any four hours on Sunday between 9 am and 3 pm.

> Show me the price and booking details for the Yaris.

> Check my upcoming reservations.

The agent asks for confirmation before [booking](references/booking.md). It can also [cancel a specific reservation](references/cancellation.md) after you approve and it verifies that cancellation is free.
