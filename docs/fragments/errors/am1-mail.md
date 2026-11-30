## Agent mail (AM1)
| Code | Status | Message / what to do |
|---|---|---|
| `mail.invalid` | 400 | "That message could not be sent." / Names what was wrong (no thread, an argument the tool does not have, a reference over 200 characters). Send it again with a thread and some text. The sending model reads this as the tool's answer. |
| `mail.empty` | 422 | "A message needs some text." / Write what the other thread should know, in a few sentences. |
| `mail.too_long` | 422 | "That message is <n> characters, and the limit is 4,000." / Shorten it, or put the detail in a note and send only its id in `ref`. |
| `mail.no_sender` | 422 | "Messages are sent from a thread." / The call was not made in a thread, so there is nobody to send as. Ask the person to send the message. |
| `mail.unknown_thread` | 404 | "There is no thread \"<name>\" to send to" (or "More than one thread is called \"<name>\""). / Name the thread by its id, or by its exact title when it is in this notebook; a title never finds a thread in another notebook. When several share a title the hint lists their ids. A thread that was deleted cannot be written to. |
| `mail.to_self` | 422 | "A thread cannot send a message to itself." / Name another thread. |
| `mail.cannot_receive` | 422 | "<Thread> runs on an engine that cannot receive messages yet." / Messages reach threads NVX Ancile answers itself (Claude Code and ACP engine threads have no turn boundary here yet). Tell the person, who can write in that thread. |
| `mail.mailbox_full` | 429 | "<Thread> already has 20 messages waiting." / It reads them at its next turn. Wait for that, or tell the person instead of sending more. |
| `mail.loop_guard` | 429 | "Messages between <A> and <B> were stopped." / The two threads sent each other more than 6 messages in 10 minutes without the person. Stop sending, and tell the person what you need. Messages can go again once the person writes in either thread, or after 10 minutes. Both threads get a notice saying so. |
