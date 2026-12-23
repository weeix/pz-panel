// Everything the Worker says, in each language. `join` is "" until the admin enters an address.
import { IDLE_MS } from "./idle.js";

const IDLE = IDLE_MS / 60_000;

export const TEXT = {
  en: {
    join: (s) => `\`${s.host}\` port \`${s.port}\``,
    ready: (join) => `🟢 The server is ready to play${join && `: ${join}`}`,
    idle: () => `💤 Nobody has played for ${IDLE} minutes. The VM is still on, and a paid VM still costs money`,
    stopping: `💤 Nobody has played for ${IDLE} minutes, so the VM is shutting down. Use \`/pz start\` to start it again`,
    down: () => "⚠️ The VM is on, but the game has not answered for 15 minutes",
    silent: "⚠️ The VM is on, but the watcher has been silent for more than 5 minutes",
    off: "🔴 The VM is off. Use `/pz start` to start it",
    started: (who) => `🟡 ${who} is starting the server. It takes about 5 minutes`,
    starting: "Starting. It takes about 5 minutes, and the room gets a message when you can join",
    alreadyOn: "The VM is already on",
    cannotStart: (vm) => `It cannot start right now (VM state: ${vm}). Try again in a moment`,
    playing: (s, join) => `🟢 On, ${s.players}/${s.max} playing${join && `\nJoin at ${join}`}`,
    loading: "🟡 The VM is on and the game is loading",
    unknown: "⚠️ The VM is on, but the watcher has not reported yet",
    vm: (vm) => `🟡 VM state: ${vm}`,
    notSetUp: "This Discord server is not set up yet. The bot's owner has to do that on the admin page",
    notAllowed: "You are not allowed to use this command",
    failed: "That did not work. Try again, and tell the admin if it keeps failing",
    test: "🧪 Test message from pz-panel. This room will get the server's notices",
  },
  th: {
    join: (s) => `\`${s.host}\` พอร์ต \`${s.port}\``,
    ready: (join) => `🟢 เซิร์ฟเวอร์พร้อมเล่นแล้ว${join && `: ${join}`}`,
    idle: () => `💤 ไม่มีคนเล่นมา ${IDLE} นาทีแล้ว VM ยังเปิดอยู่ ถ้าเป็นเครื่องเสียเงินก็ยังคิดเงินอยู่`,
    stopping: `💤 ไม่มีคนเล่นมา ${IDLE} นาทีแล้ว กำลังปิด VM พิมพ์ \`/pz start\` เพื่อเปิดใหม่`,
    down: () => "⚠️ VM เปิดอยู่ แต่เกมไม่ตอบมา 15 นาทีแล้ว",
    silent: "⚠️ VM เปิดอยู่ แต่ตัวเฝ้าเงียบไปเกิน 5 นาที",
    off: "🔴 VM ปิดแล้ว พิมพ์ `/pz start` เพื่อเปิด",
    started: (who) => `🟡 ${who} สั่งเปิดเซิร์ฟเวอร์ รอประมาณ 5 นาที`,
    starting: "กำลังเปิด รอประมาณ 5 นาที จะแจ้งในห้องเมื่อเข้าเล่นได้",
    alreadyOn: "VM เปิดอยู่แล้ว",
    cannotStart: (vm) => `ยังเปิดไม่ได้ตอนนี้ (สถานะ VM: ${vm}) ลองใหม่ในอีกสักครู่`,
    playing: (s, join) => `🟢 เปิดอยู่ มีคนเล่น ${s.players}/${s.max}${join && `\nเข้าเล่นที่ ${join}`}`,
    loading: "🟡 VM เปิดแล้ว เกมกำลังโหลด",
    unknown: "⚠️ VM เปิดอยู่ แต่ยังไม่ได้ข้อมูลจากตัวเฝ้า",
    vm: (vm) => `🟡 สถานะ VM: ${vm}`,
    notSetUp: "เซิร์ฟเวอร์ Discord นี้ยังไม่ได้ตั้งค่า ให้เจ้าของบอตตั้งค่าในหน้าแอดมินก่อน",
    notAllowed: "คุณยังไม่มีสิทธิ์ใช้คำสั่งนี้",
    failed: "ทำไม่สำเร็จ ลองใหม่อีกครั้ง ถ้ายังไม่ได้ให้แจ้งแอดมิน",
    test: "🧪 ข้อความทดสอบจาก pz-panel ห้องนี้จะได้รับแจ้งเตือนของเซิร์ฟเวอร์",
  },
};

export const joinAt = (s) => (s.host ? TEXT[s.lang].join(s) : "");

// People choose their own names. Escaping the punctuation stops Discord from showing links or formatting.
export const plain = (name) => name.replace(/[!-/:-@[-`{-~]/g, "\\$&");
