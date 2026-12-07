import { dirname } from "path";

const SESSION_PATH =
  process.env.SESSION_PATH ||
  "./session";

const PHONE_NUMBER =
  (process.env.PHONE_NUMBER || "")
    .replace(/[^0-9]/g, "");

const OWNER_NUMBER =
  (
    process.env.OWNER_NUMBER ||
    ""
  ).replace(/[^0-9]/g, "");

export const config = {

  BOT_NAME:
    process.env.BOT_NAME ||
   "🥀 ᴛʜᴇ ʟᴏɴᴇʟʏ ᴍᴀɴ 🥀",

  PREFIX:
    process.env.PREFIX ||
    ".",

  PHONE_NUMBER,2348037013997

  OWNER_NUMBER,2348037013997

  SESSION_PATH,

  DATA_PATH:
    process.env.DATA_PATH ||
    dirname(SESSION_PATH),

  MODE:
    (process.env.MODE || "private").toLowerCase(),

  VERSION:
    "3.0.0"
};
