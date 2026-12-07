import {
  DisconnectReason
} from "@whiskeysockets/baileys";

import {
  config
} from "./config.js";

import {
  createClient
} from "./lib/client.js";

import {
  findCommand,
  loadPlugins
} from "./lib/command.js";

import {
  getSender,
  getText,
  isGroup,
  isOwner,
  normalizeNumber,
  reply,
  formatLONELYMANText
} from "./lib/message.js";

import {
  settings
} from "./lib/database.js";

import {
  handleStatus
} from "./lib/status.js";

import { handleGroupProtection, handleGroupStatusProtection, handleGroupAdminEvent, runGroupSchedules, handleDeletedMessage } from "./plugins/group/protection.js";
import { trackGroupPresence } from "./lib/group-presence.js";
import { recordChatMessage } from "./lib/chat-history.js";
import { addChattedJid, addSavedContact, importHistorySync } from "./lib/contact-directory.js";


let reconnecting = false;
let groupScheduleTimer = null;
let scheduledSocket = null;


/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   SAFE POSITIVE REACTIONS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */

const MESSAGE_REACTIONS = [
  "❤️",
  "🩷",
  "🙃",
  "💕",
  "🌚",
  "😍",
  "😌",
  "☺️",
  "💭",
  "🤔",
  "🙌",
  "👍",
  "✨",
  "⭐",
  "😪",
  "💯",
  "👑",
  "💎",
  "🪼",
  "🦋"
];


function randomReaction() {

  return MESSAGE_REACTIONS[
    Math.floor(
      Math.random() *
      MESSAGE_REACTIONS.length
    )
  ];
}


/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   BACKGROUND FEATURES
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */

async function backgroundFeatures(
  sock,
  message
) {

  const jid =
    message.key?.remoteJid;


  if (!jid) {

    return;
  }


  if (
    jid === "status@broadcast"
  ) {

    return;
  }


  const msg =
    message.message || {};


  /*
    Ignore reaction/protocol events
    so the bot doesn't create loops.
  */

  if (
    msg.reactionMessage ||
    msg.protocolMessage ||
    msg.senderKeyDistributionMessage
  ) {

    return;
  }


  /*
    AUTO READ
  */

  if (
    settings.autoRead &&
    !message.key.fromMe
  ) {

    await sock.readMessages(
      [message.key]
    ).catch(
      () => {}
    );
  }


  /*
    AUTO RECORDING
  */

  if (
    settings.autoRecording &&
    !message.key.fromMe
  ) {

    await sock.sendPresenceUpdate(
      "recording",
      jid
    ).catch(
      () => {}
    );


    setTimeout(
      () => {

        sock.sendPresenceUpdate(
          "paused",
          jid
        ).catch(
          () => {}
        );

      },
      1500
    );


  } else if (
    settings.autoTyping &&
    !message.key.fromMe
  ) {

    /*
      AUTO TYPING
    */

    await sock.sendPresenceUpdate(
      "composing",
      jid
    ).catch(
      () => {}
    );


    setTimeout(
      () => {

        sock.sendPresenceUpdate(
          "paused",
          jid
        ).catch(
          () => {}
        );

      },
      1500
    );

  }


  /*
    AUTO REACT TO NORMAL MESSAGES

    Controlled by:
    .autoreactmsg on
    .autoreactmsg off
  */

  if (
    settings.autoReactMsg
  ) {

    await sock.sendMessage(
      jid,
      {
        react: {

          text:
            randomReaction(),

          key:
            message.key
        }
      }
    ).catch(
      () => {}
    );

  }

}


/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   GROUP PERMISSIONS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */

async function getGroupPermissions(
  sock,
  message
) {

  const jid =
    message.key.remoteJid;


  const result = {

    isGroup:
      isGroup(jid),

    senderAdmin:
      false,

    botAdmin:
      false,

    metadata:
      null

  };


  if (!result.isGroup) {

    return result;
  }


  try {

    const metadata =
      await sock.groupMetadata(
        jid
      );


    result.metadata =
      metadata;


    const groupOwnerNumber = normalizeNumber(settings.ownerNumber || config.OWNER_NUMBER);
    const normalizeIds = value =>
      [value?.id,value?.jid,value?.phoneNumber,value?.lid]
        .filter(Boolean)
        .map(normalizeNumber)
        .filter(Boolean);
    const senderIds = [
      getSender(message),
      message.key?.participant,
      message.key?.remoteJid
    ].filter(Boolean).map(normalizeNumber).filter(Boolean);
    const botIds = [
      sock.user?.id,
      sock.user?.lid,
      sock.user?.phoneNumber,
      sock.user?.jid
    ].filter(Boolean).map(normalizeNumber).filter(Boolean);

    for (const participant of metadata.participants || []) {
      const ids = normalizeIds(participant);
      const admin = participant.admin === "admin" ||
        participant.admin === "superadmin" ||
        Boolean(participant.admin);

      if (admin && ids.some(id => senderIds.includes(id))) {
        result.senderAdmin = true;
      }
      if (admin && ids.some(id => botIds.includes(id))) {
        result.botAdmin = true;
      }
    }

    // Explicit group-owner override: the owner can run group-admin commands
    // even if their participant record is returned in an alternate JID format.
    if (senderIds.includes(groupOwnerNumber)) {
      result.senderAdmin = true;
    }


  } catch (error) {

    console.log(
      "⚠️ Group metadata error:",
      error?.message ||
      error
    );

  }


  return result;
}

// In PRIVATE mode, the configured bot owner must be an actual group admin.
async function isOwnerAdminInGroup(sock, jid) {
  if (!jid?.endsWith("@g.us")) return false;
  const ownerNumber = normalizeNumber(settings.ownerNumber || config.OWNER_NUMBER);
  if (!ownerNumber) return false;
  const metadata = await sock.groupMetadata(jid).catch(() => null);
  if (!metadata) return false;
  return (metadata.participants || []).some(participant => {
    const admin = participant.admin === "admin" ||
      participant.admin === "superadmin" || Boolean(participant.admin);
    if (!admin) return false;
    const ids = [participant.phoneNumber, participant.id, participant.jid]
      .filter(Boolean).map(normalizeNumber).filter(Boolean);
    return ids.includes(ownerNumber);
  });
}


/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   COMMAND HANDLER
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */

async function handleCommand(
  sock,
  message
) {

  const jid =
    message.key.remoteJid;


  if (
    !jid ||
    jid === "status@broadcast"
  ) {

    return;
  }


  const text =
    getText(
      message.message
    ).trim();


  const prefix =
    settings.prefix ||
    config.PREFIX;


  if (
    !text.startsWith(
      prefix
    )
  ) {

    return;
  }


  const body =
    text
      .slice(
        prefix.length
      )
      .trim();


  if (!body) {

    return;
  }


  const pieces =
    body.split(/\s+/);


  const commandName =
    (
      pieces.shift() ||
      ""
    ).toLowerCase();


  const args =
    pieces;


  const command =
    findCommand(
      commandName
    );


  if (!command) {

    return;
  }

  // React to each recognized command message with a light positive emoji.
  if (!message.key?.fromMe) {
    await sock.sendMessage(jid, {
      react: { text: randomReaction(), key: message.key }
    }).catch(() => {});
  }

  const owner =
    isOwner(message);


  /*
    PRIVATE MODE: only the owner can issue commands, and in groups
    the owner must be an actual group admin.
  */
  if (settings.mode === "private") {
    if (!owner) return;
    if (isGroup(jid) && !(await isOwnerAdminInGroup(sock, jid))) return;
  }


  /*
    OWNER ONLY
  */

  if (
    command.ownerOnly &&
    !owner
  ) {

    return reply(
      sock,
      message,
      "❌ This command is for the bot owner only."
    );
  }


  /*
    GROUP ONLY
  */

  if (
    command.groupOnly &&
    !isGroup(jid)
  ) {

    return reply(
      sock,
      message,
      "❌ This command can only be used in groups."
    );
  }


  let permissions = {

    isGroup:
      isGroup(jid),

    senderAdmin:
      false,

    botAdmin:
      false,

    metadata:
      null

  };


  if (
    command.adminOnly ||
    command.botAdminOnly ||
    command.groupOnly
  ) {

    permissions =
      await getGroupPermissions(
        sock,
        message
      );
  }


  /*
    ADMIN ONLY
  */

  if (
    command.adminOnly &&
    !permissions.senderAdmin &&
    !owner
  ) {

    return reply(
      sock,
      message,
      "❌ Group admins only."
    );
  }


  /*
    BOT MUST BE ADMIN
  */

  if (
    command.botAdminOnly &&
    !permissions.botAdmin
  ) {

    return reply(
      sock,
      message,
      "❌ Make Black Beast an admin first."
    );
  }


  console.log(
    `⚡ Command: ${command.name}`
  );


  try {

    // Give every command a branded socket so direct text replies and
    // media captions use the same Prince frame as the reply() helper.
    const commandSock = new Proxy(sock, {
      get(target, property) {
        if (property === "sendMessage") {
          return async (chatJid, payload, options) => {
            if (!payload || typeof payload !== "object") {
              return target.sendMessage(chatJid, payload, options);
            }

            const brandedPayload = { ...payload };
            if (typeof brandedPayload.text === "string") {
              brandedPayload.text = formatPrincessText(brandedPayload.text);
            }
            if (typeof brandedPayload.caption === "string") {
              brandedPayload.caption = formatPrincessText(brandedPayload.caption);
            }
            return target.sendMessage(chatJid, brandedPayload, options);
          };
        }

        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      }
    });

    await command.handler({

      sock: commandSock,

      // Raw socket is available only for commands that deliberately need
      // to send unformatted recipient content, such as .broadcast.
      rawSock: sock,

      message,

      args,

      text,

      command,

      isOwner:
        owner,

      isGroup:
        permissions.isGroup,

      senderAdmin:
        permissions.senderAdmin,

      botAdmin:
        permissions.botAdmin,

      groupMetadata:
        permissions.metadata,

      config,

      settings

    });


  } catch (error) {

    console.log(
      `❌ Command error [${command.name}]:`,
      error
    );


    await reply(
      sock,
      message,

      `⚠️ Command failed:\n${
        error?.message ||
        "Unknown error"
      }`
    ).catch(
      () => {}
    );

  }

}


/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   START BLACK BEAST
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */

async function startBlackBeast() {

  console.log("");
  console.log(
    "━━━━━━━━━━━━━━━━━━━━━━━━━━"
  );
  console.log(
    `🪼 ${config.BOT_NAME}`
  );
  console.log(
    `⚡ Version ${config.VERSION}`
  );
  console.log(
    "━━━━━━━━━━━━━━━━━━━━━━━━━━"
  );
  console.log("");


  const {
    sock,
    state
  } =
    await createClient();

  const originalSendMessage = sock.sendMessage.bind(sock);
  sock.sendMessage = async (jid, payload, options) => {
    let outgoing = payload;
    if (payload && typeof payload === "object") {
      outgoing = { ...payload };
      if (typeof outgoing.text === "string") outgoing.text = formatPrincessText(outgoing.text);
      if (typeof outgoing.caption === "string") outgoing.caption = formatPrincessText(outgoing.caption);
    }
    const result = await originalSendMessage(jid, outgoing, options);
    try { const bodyText = outgoing?.text || outgoing?.caption || ""; if (jid?.endsWith("@s.whatsapp.net") && result?.key?.id) recordChatMessage({ jid, direction: "sent", timestamp: Date.now(), id: result.key.id, text: bodyText }); }
    catch (error) { console.log("History outgoing log error:", error?.message || error); }
    return result;
  };
  // Build a durable index of direct WhatsApp contacts and private chats.
  const contactRows = value => Array.isArray(value) ? value : Array.isArray(value?.contacts) ? value.contacts : [];
  const chatRows = value => Array.isArray(value) ? value : Array.isArray(value?.chats) ? value.chats : [];
  sock.ev.on("messaging-history.set", payload => {
    try {
      const counts = importHistorySync(payload || {});
      console.log("📒 WhatsApp history indexed:", counts);
    } catch (error) {
      console.log("Contact history sync error:", error?.message || error);
    }
  });
  sock.ev.on("contacts.set", payload => {
    for (const contact of contactRows(payload)) addSavedContact(contact);
  });
  sock.ev.on("contacts.upsert", payload => {
    for (const contact of contactRows(payload)) addSavedContact(contact);
  });
  sock.ev.on("contacts.update", payload => {
    for (const contact of contactRows(payload)) addSavedContact(contact);
  });
  sock.ev.on("chats.set", payload => {
    for (const chat of chatRows(payload)) addChattedJid(chat?.id || chat?.jid, Number(chat?.conversationTimestamp || 0) * 1000 || Date.now());
  });
  sock.ev.on("chats.upsert", payload => {
    for (const chat of chatRows(payload)) addChattedJid(chat?.id || chat?.jid, Number(chat?.conversationTimestamp || 0) * 1000 || Date.now());
  });

  scheduledSocket = sock;
  if (!groupScheduleTimer) {
    groupScheduleTimer = setInterval(() => {
      if (scheduledSocket) runGroupSchedules(
        scheduledSocket,
        jid => settings.mode !== "private" || isOwnerAdminInGroup(scheduledSocket, jid)
      ).catch(error => console.log("Group schedule error:", error?.message || error));
    }, 30000);
  }


  /*
    PAIRING
  */

  if (
    !state.creds.registered &&
    config.PHONE_NUMBER
  ) {

    setTimeout(
      async () => {

        try {

          const code =
            await sock.requestPairingCode(
              config.PHONE_NUMBER
            );


          console.log("");
          console.log(
            "🔐 PAIRING CODE:"
          );
          console.log(code);
          console.log("");


        } catch (error) {

          console.log(
            "❌ Pairing error:",
            error?.message ||
            error
          );

        }

      },
      4000
    );

  }


  /* ━━━━━━━━━━━━━━━━━━━━━━━━━
     MESSAGE EVENTS
  ━━━━━━━━━━━━━━━━━━━━━━━━━ */

  sock.ev.on(
    "call",
    async calls => {
      if (!settings.antiCall) return;
      for (const call of calls || []) {
        if (call.status !== "offer") continue;
        try {
          await sock.rejectCall(call.id, call.from);
          await sock.sendMessage(call.from, {
            text: "📵 Lonely man does not accept WhatsApp calls. Please send a message instead."
          });
        } catch (error) {
          console.log("⚠️ Could not reject call:", error?.message || error);
        }
      }
    }
  );


  sock.ev.on("group-participants.update", async update => {
    try {
      if (settings.mode === "private" && !(await isOwnerAdminInGroup(sock, update.id))) return;
      await handleGroupAdminEvent(sock, update).catch(error => console.log("Group protection event error:", error?.message || error));
      const template = update.action === "add"
        ? settings.welcomeText
        : update.action === "remove"
          ? settings.goodbyeText
          : "";
      if (!template) return;
      const metadata = await sock.groupMetadata(update.id).catch(() => null);
      const groupName = metadata?.subject || "this group";
      for (const participant of update.participants || []) {
        const number = String(participant || "").split("@")[0];
        const rendered = String(template)
          .replace(/\\{user\\}/gi, "@" + number)
          .replace(/\\{group\\}/gi, groupName);
        await sock.sendMessage(update.id, {
          text: formatPrincessText(rendered),
          mentions: [participant]
        });
      }
    } catch (error) {
      console.log("⚠️ Group welcome/goodbye error:", error?.message || error);
    }
  });


  sock.ev.on("presence.update", update => trackGroupPresence(update));

  sock.ev.on("messages.update", async updates => {
    for (const update of updates || []) {
      try {
        const jid = update?.key?.remoteJid;
        if (settings.mode === "private" && jid?.endsWith("@g.us") && !(await isOwnerAdminInGroup(sock, jid))) continue;
        await handleDeletedMessage(sock, update);
      } catch (error) { console.log("Delete protection error:", error?.message || error); }
    }
  });


  sock.ev.on(
    "messages.upsert",

    async event => {

      if (
        event.requestId
      ) {

        return;
      }


      if (
        event.type !== "notify" &&
        event.type !== "append"
      ) {

        return;
      }


      for (
        const message
        of event.messages
      ) {

        try {

          const incomingJid = message.key?.remoteJid || "";
          if (settings.mode === "private" && incomingJid.endsWith("@g.us") &&
              !(await isOwnerAdminInGroup(sock, incomingJid))) {
            continue;
          }

          try {
            const remoteJid = message.key?.remoteJid || "";
            if (remoteJid.endsWith("@s.whatsapp.net") && message.key?.id) {
              const body = message.message || {};
              const bodyText = body.conversation || body.extendedTextMessage?.text || body.imageMessage?.caption || body.videoMessage?.caption || body.documentMessage?.caption || "";
              const messageTime = Number(message.messageTimestamp || Math.floor(Date.now()/1000))*1000;
              addChattedJid(remoteJid, messageTime);
              recordChatMessage({ jid: remoteJid, direction: message.key.fromMe ? "sent" : "received", timestamp: messageTime, id: message.key.id, text: bodyText });
              if (!message.key.fromMe && /^(stop|unsubscribe|opt out)$/i.test(String(bodyText).trim())) {
                const number = remoteJid.split("@")[0].replace(/[^0-9]/g, "");
                settings.bulkOptIns = (settings.bulkOptIns || []).filter(value => value !== number);
                saveSettings(settings);
                await sock.sendMessage(remoteJid, { text: "You have been opted out of Prince bulk messages. No further bulk messages will be sent to this number." });
              }
            }
          } catch (error) { console.log("History incoming log error:", error?.message || error); }

          /*
            SKIP EMPTY EVENTS
          */

          if (
            !message?.message
          ) {

            continue;
          }


          /*
            STATUS
          */

          if (
            message.key.remoteJid ===
            "status@broadcast"
          ) {

            await handleStatus(
              sock,
              message
            );

            continue;
          }


          /*
            BACKGROUND FEATURES
          */

          if (await handleGroupStatusProtection(sock, message)) continue;

          if (await handleGroupProtection(sock, message)) continue;


          await backgroundFeatures(
            sock,
            message
          );


          /*
            COMMANDS
          */

          await handleCommand(
            sock,
            message
          );


        } catch (error) {

          console.log(
            "⚠️ Message processor error:",
            error?.message ||
            error
          );

        }

      }

    }
  );


  /* ━━━━━━━━━━━━━━━━━━━━━━━━━
     CONNECTION EVENTS
  ━━━━━━━━━━━━━━━━━━━━━━━━━ */

  sock.ev.on(
    "connection.update",

    async ({
      connection,
      lastDisconnect
    }) => {

      if (
        connection ===
        "connecting"
      ) {

        console.log(
          "🔄 Connecting..."
        );
      }


      if (
        connection === "open"
      ) {

        reconnecting =
          false;

        if (settings.alwaysOnline) {
          await sock.sendPresenceUpdate("available").catch(() => {});
        }


        console.log("");
        console.log(
          "✅ BLACK BEAST MD CONNECTED"
        );
        console.log(
          `🌐 Mode: ${settings.mode}`
        );
        console.log(
          `🔑 Prefix: ${
            settings.prefix ||
            config.PREFIX
          }`
        );
        console.log(
          `👁️ Status View: ${
            settings.autoViewStatus
              ? "ON"
              : "OFF"
          }`
        );
        console.log(
          `💖 Status React: ${
            settings.autoReactStatus
              ? "ON"
              : "OFF"
          }`
        );
        console.log(
          `💬 Message React: ${
            settings.autoReactMsg
              ? "ON"
              : "OFF"
          }`
        );
        console.log("");

      }


      if (
        connection === "close"
      ) {

        const statusCode =
          lastDisconnect
            ?.error
            ?.output
            ?.statusCode;


        console.log(
          `⚠️ Connection closed: ${
            statusCode ||
            "unknown"
          }`
        );


        if (
          statusCode ===
          DisconnectReason.loggedOut
        ) {

          console.log(
            "❌ Session logged out."
          );

          return;
        }


        if (!reconnecting) {

          reconnecting =
            true;


          console.log(
            "🔄 Reconnecting in 5 seconds..."
          );


          setTimeout(
            async () => {

              reconnecting =
                false;


              try {

                await startBlackBeast();

              } catch (error) {

                console.log(
                  "❌ Reconnect error:",
                  error
                );

              }

            },
            5000
          );

        }

      }

    }
  );

}


/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   PROCESS PROTECTION
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */

process.on(
  "uncaughtException",

  error => {

    console.log(
      "❌ Uncaught:",
      error
    );

  }
);


process.on(
  "unhandledRejection",

  error => {

    console.log(
      "❌ Rejection:",
      error
    );

  }
);


/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   BOOT
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */

async function boot() {

  config.PREFIX =
    settings.prefix ||
    config.PREFIX;


  config.BOT_NAME =
    settings.botName ||
    config.BOT_NAME;


  console.log(
    "🧩 Loading Black Beast plugins..."
  );


  await loadPlugins();


  await startBlackBeast();

}


boot().catch(
  error => {

    console.error(
      "❌ BLACK BEAST STARTUP FAILED:",
      error
    );

    process.exit(1);
  }
);
