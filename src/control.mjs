/** The same normalized command plan drives simulation, the source editor, and exported firmware. */
export const SERIAL_BAUD = 115200;
export const FIRMWARE_SIGNATURE = 'READY SERVO-CAR/1';
export const WATCHDOG_MS = 350;
export const MAX_STEPS = 36;
export const MAX_STEP_MS = 10000;
export const MAX_PLAN_MS = 45000;
export const DEFAULT_PROMPT = '以 40% 速度前进 1.5 秒，然后左转 600 毫秒，再前进 1 秒，最后停止';

const STOP = Object.freeze({ left: 0, right: 0, ms: 0 });
const NUMBER = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)';
const DRIVE = new RegExp(`^drive\\(\\s*(${NUMBER})\\s*,\\s*(${NUMBER})(?:\\s*,\\s*(\\d+))?\\s*\\)$`, 'i');
const WAIT = /^wait\(\s*(\d+)\s*\)$/i;

function wheelPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1) {
    throw new Error('左右轮速度必须是 −1 到 1 之间的数值。');
  }
  return Math.round(value * 100) || 0;
}

export function validatePlan(plan) {
  if (!Array.isArray(plan) || plan.length === 0 || plan.length > MAX_STEPS + 1) {
    throw new Error(`动作序列需包含 1 到 ${MAX_STEPS} 个计时步骤。`);
  }
  let total = 0;
  const result = plan.map((step, index) => {
    if (!step || typeof step !== 'object') throw new Error(`第 ${index + 1} 步无效。`);
    const { ms } = step;
    const left = wheelPercent(step.left) / 100;
    const right = wheelPercent(step.right) / 100;
    if (ms === 0 && step.left === 0 && step.right === 0) {
      if (index !== plan.length - 1) throw new Error('零时长的停止仅能用于结束动作，过程停顿需要时长。');
      return { ...STOP };
    }
    if (!Number.isInteger(ms) || ms < 50 || ms > MAX_STEP_MS) {
      throw new Error(`第 ${index + 1} 步的时长需为 50 到 ${MAX_STEP_MS} 毫秒的整数。`);
    }
    total += ms;
    return { left, right, ms };
  });
  if (result.at(-1).ms !== 0) result.push({ ...STOP });
  if (result.length > MAX_STEPS + 1) throw new Error(`动作序列最多 ${MAX_STEPS} 个计时步骤。`);
  if (total > MAX_PLAN_MS) throw new Error('动作总时长不能超过 45 秒。');
  return result;
}

function parseCommands(text) {
  const statements = text.replace(/\/\/[^\n]*/g, '').split(/[;\n]/).map(line => line.trim()).filter(Boolean);
  const plan = [];
  let pending = null;
  for (const [index, statement] of statements.entries()) {
    const drive = statement.match(DRIVE);
    const wait = statement.match(WAIT);
    if (wait) {
      plan.push({ ...(pending ?? STOP), ms: Number(wait[1]) });
      pending = null;
      continue;
    }
    if (pending && (pending.left !== 0 || pending.right !== 0)) {
      throw new Error(`第 ${index} 条 drive 后需要 wait(ms)。`);
    }
    if (drive) {
      const [left, right] = drive.slice(1, 3).map(Number);
      wheelPercent(left);
      wheelPercent(right);
      if (drive[3] === undefined) pending = { left, right };
      else {
        plan.push({ left, right, ms: Number(drive[3]) });
        pending = null;
      }
    } else if (/^stop\(\s*\)$/i.test(statement)) pending = { ...STOP };
    else throw new Error(`无法识别第 ${index + 1} 条命令。支持 drive(left,right)、wait(ms)、stop()。`);
  }
  if (pending && (pending.left !== 0 || pending.right !== 0)) throw new Error('最后一条 drive 后需要 wait(ms)。');
  if (pending) plan.push({ ...STOP });
  return validatePlan(plan);
}

const DIGITS = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 半: 0.5 };

function quantity(text) {
  if (Object.hasOwn(DIGITS, text)) return DIGITS[text];
  if (text.includes('十')) {
    const [tens, ones] = text.split('十');
    return (tens ? DIGITS[tens] : 1) * 10 + (ones ? DIGITS[ones] : 0);
  }
  return Number(text);
}

const QUANTITY = '(?:\\d+(?:\\.\\d+)?|\\.\\d+|[一二两三四五六七八九]?十[一二三四五六七八九]?|[零一二两三四五六七八九半])';
const DURATION = new RegExp(`(?:持续|维持|运行|用时|约)?\\s*(${QUANTITY})\\s*(毫秒|ms|秒钟|秒|s)`, 'i');
const ACTION = /^(?:让(?:小车)?|小车|请|先|然后|接着|随后|最后|再|并|向|往|原地|慢速|低速|中速|高速|快速|全速|的速度|速度|以|用|按|转速|以速度|然后再|并且)+\s*/;
const ACTION_WORD = /^(向左转弯|向右转弯|向左转|向右转|直线前进|向前行驶|向后行驶|原地左转|原地右转|往前|往后|向前|向后|左转弯|右转弯|停止|停下|停顿|等待|暂停|前进|后退|倒车|左转|右转|刹车|停)/;
const SPEED = /(?:(?:速度|转速|占比|功率)\s*(?:为|是|设为|用)?\s*|(?:以|用|按)\s*)?(\d+(?:\.\d+)?)\s*%\s*(?:的?速度|的?转速|功率)?/;
const SPEED_WORDS = { 慢速: 0.25, 低速: 0.25, 中速: 0.45, 高速: 0.7, 快速: 0.7, 全速: 1 };

function parseLanguage(text) {
  const clauses = text.split(/[,;\n。!]+|然后|接着|随后|最后|再(?=往|向|前|后|左|右|倒|停|等)/).map(clause => clause.trim()).filter(Boolean);
  const plan = [];
  let speed = 0.4;
  for (const clause of clauses) {
    const speedMatch = clause.match(SPEED);
    const speedWord = Object.keys(SPEED_WORDS).find(word => clause.includes(word));
    if (speedMatch) speed = wheelPercent(Number(speedMatch[1]) / 100) / 100;
    else if (speedWord) speed = SPEED_WORDS[speedWord];
    let content = clause.replace(SPEED, '').trim();
    if (speedWord) content = content.replace(speedWord, '').trim();
    if (!content && (speedMatch || speedWord)) continue;
    let motion = content.match(ACTION_WORD);
    while (!motion && ACTION.test(content)) {
      content = content.replace(ACTION, '');
      motion = content.match(ACTION_WORD);
    }
    if (!motion) throw new Error(`无法识别「${clause}」。可输入前进、后退、左转、右转或停止，并注明时长。`);
    const verb = motion[0];
    content = content.slice(verb.length).trim();
    const time = content.match(DURATION);
    if (time) content = content.replace(time[0], '').trim();
    if (content) throw new Error(`无法识别「${clause}」中的「${content}」。请使用百分比速度和秒／毫秒时长。`);
    const stopping = /^(停|等|暂|刹)/.test(verb);
    const ms = time ? Math.round(quantity(time[1]) * (/^(毫秒|ms)$/i.test(time[2]) ? 1 : 1000)) : stopping ? 0 : 1000;
    let left = stopping ? 0 : speed;
    let right = stopping ? 0 : speed;
    if (/左/.test(verb)) left = -speed;
    if (/右/.test(verb)) right = -speed;
    if (/后|倒/.test(verb)) { left = -speed; right = -speed; }
    plan.push({ left, right, ms });
  }
  return validatePlan(plan);
}

/** Compile a bounded teaching command language, or supported Chinese motion phrases. */
export function compileMotion(input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('请先输入动作说明或代码。');
  if (input.length > 4000) throw new Error('动作输入最多 4000 字符。');
  const text = input.normalize('NFKC').trim();
  return /\b(?:drive|wait|stop)\s*\(/i.test(text) ? parseCommands(text) : parseLanguage(text);
}

export const DEFAULT_PLAN = Object.freeze(compileMotion(DEFAULT_PROMPT).map(Object.freeze));

export function planText(plan) {
  return validatePlan(plan).map(({ left, right, ms }) => {
    const command = left || right ? `drive(${left.toFixed(2)}, ${right.toFixed(2)})` : 'stop()';
    return ms ? `${command}\nwait(${ms})` : command;
  }).join('\n');
}

/** Timeline durations and command indices use milliseconds from the start of the program. */
export function timeline(plan) {
  let cursor = 0;
  return validatePlan(plan).map(({ left, right, ms }) => {
    const start = cursor;
    cursor += ms;
    return { left, right, ms, start, end: cursor };
  });
}

export function motionAt(plan, timeMs) {
  const step = timeline(plan).find(({ start, end }) => timeMs >= start && timeMs < end);
  return { left: step?.left ?? 0, right: step?.right ?? 0 };
}

export function serialDrive(left, right) {
  return `DRIVE ${wheelPercent(left)} ${wheelPercent(right)}\n`;
}

export function defaultHardware() {
  return {
    board: 'esp32c6', leftPin: null, rightPin: null,
    leftNeutral: 1500, rightNeutral: 1500, leftSpan: 250, rightSpan: 250,
    leftSign: 1, rightSign: -1,
  };
}

/** Mosaico 小车 v2, J7/J8 -> XIAO C6 D8/D9. Confirm the actual connector-to-side mapping. */
export function xiaoC6Hardware() {
  return { ...defaultHardware(), leftPin: 19, rightPin: 20 };
}

// 2026-12-05 schematic: J7 and J8 signals reach D8 and D9 through R12 and R13.
// Install the left wheel on J7 and the right wheel on J8 to use this convention.
export function mosaicoV4Hardware(settings = defaultHardware()) {
  return {...settings, board: 'esp32c6', leftPin: 19, rightPin: 20};
}

export function validateHardware(config) {
  const maxPins = {esp32c6: 30, esp32s3: 48, esp32s31: 61};
  if (!config || !Object.hasOwn(maxPins, config.board)) throw new Error('请选择 ESP32-C6、ESP32-S3 或 ESP32-S31。');
  const unavailable = {
    esp32c6: [12, 13, 24, 25, 26, 27, 28, 29, 30],
    esp32s3: [19, 20, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 46],
    esp32s31: [19, 20, 29, 33, 34, 41, 61],
  }[config.board];
  for (const side of ['left', 'right']) {
    const label = side === 'left' ? '左' : '右';
    const pin = config[`${side}Pin`];
    const neutral = config[`${side}Neutral`];
    const span = config[`${side}Span`];
    const sign = config[`${side}Sign`];
    if (pin !== null && (!Number.isInteger(pin) || pin < 0 || pin > maxPins[config.board] || unavailable.includes(pin))) {
      throw new Error(`${label}舵机 GPIO 需为可输出且未用于本板 USB 或保留接口的引脚。`);
    }
    if (!Number.isInteger(neutral) || neutral < 1400 || neutral > 1600) throw new Error(`${label}舵机中位需在 1400–1600 µs 内。`);
    if (!Number.isInteger(span) || span < 50 || span > 400 || neutral - span < 1000 || neutral + span > 2000) {
      throw new Error(`${label}舵机脉宽偏移需在 50–400 µs 内，总脉宽保持 1000–2000 µs。`);
    }
    if (sign !== -1 && sign !== 1) throw new Error(`${label}舵机方向需选正向或反向。`);
  }
  if (config.leftPin !== null && config.leftPin === config.rightPin) throw new Error('左右舵机必须使用不同的 GPIO。');
  return config;
}

export function pulseWidth(speed, neutral, span, direction) {
  return neutral + Math.round(wheelPercent(speed) * span * direction / 100);
}

/** Arduino-ESP32 3.x sketch for continuous-rotation servos, with a finite plan and dead-man stop. */
export function generateFirmware(plan, hardware = defaultHardware()) {
  const steps = validatePlan(plan);
  const config = validateHardware(hardware);
  if (config.board === 'esp32s31') throw new Error('ESP32-S31 请选择「编译烧录」，通过 ESP-IDF 生成固件。');
  const target = config.board === 'esp32c6' ? 'ESP32C6' : 'ESP32S3';
  const pinGuard = config.leftPin === null || config.rightPin === null
    ? '#error "Enter confirmed left and right servo GPIO in the workbench first."\n' : '';
  const stepRows = steps.map(({ left, right, ms }) => `  {${wheelPercent(left)}, ${wheelPercent(right)}, ${ms}}`).join(',\n');
  return `// 舵机小车 · Arduino-ESP32 3.x · 双连续旋转 SG90
// Verify connector-to-side mapping and each servo's neutral with the wheels lifted.
// Use the calibrated 5 V servo rail and a common signal ground.
// USB CDC console only. PING, DRIVE left right, RUN and STOP require newline framing.
#include <Arduino.h>
#include <stdlib.h>
#include <string.h>

#if !defined(CONFIG_IDF_TARGET_${target})
#error "Select the ${target} board target matching the workbench configuration."
#endif
#if !defined(ARDUINO_USB_CDC_ON_BOOT) || !ARDUINO_USB_CDC_ON_BOOT
#error "Enable USB CDC On Boot for the desktop serial console."
#endif
${pinGuard}constexpr int LEFT_PIN = ${config.leftPin ?? -1};
constexpr int RIGHT_PIN = ${config.rightPin ?? -1};
constexpr int LEFT_NEUTRAL_US = ${config.leftNeutral};
constexpr int RIGHT_NEUTRAL_US = ${config.rightNeutral};
constexpr int LEFT_SPAN_US = ${config.leftSpan};
constexpr int RIGHT_SPAN_US = ${config.rightSpan};
constexpr int LEFT_DIRECTION = ${config.leftSign};
constexpr int RIGHT_DIRECTION = ${config.rightSign};
constexpr uint32_t PWM_HZ = 50;
constexpr uint8_t PWM_BITS = 14;
constexpr uint32_t WATCHDOG_MS = ${WATCHDOG_MS};
constexpr uint32_t PERIOD_US = 1000000U / PWM_HZ;

struct Step { int8_t left, right; uint16_t durationMs; };
constexpr Step PROGRAM[] = {
${stepRows}
};
constexpr size_t STEP_COUNT = sizeof(PROGRAM) / sizeof(PROGRAM[0]);

bool ready = false;
bool remoteActive = false;
bool playing = false;
size_t stepIndex = 0;
uint32_t stepStarted = 0;
uint32_t lastSeen = 0;
char input[48];
size_t inputLength = 0;
bool discardLine = false;

uint32_t pwmDuty(int pulseUs) {
  return (pulseUs * (1UL << PWM_BITS) + PERIOD_US / 2) / PERIOD_US;
}

// Keep integer rounding consistent with the speed/pulse display in the workbench.
int pulse(int speed, int neutral, int span, int direction) {
  int signedOffset = speed * span * direction;
  int rounded = signedOffset >= -50 ? (signedOffset + 50) / 100 : -((-signedOffset + 49) / 100);
  return neutral + rounded;
}

void drive(int left, int right) {
  ledcWrite(LEFT_PIN, pwmDuty(pulse(left, LEFT_NEUTRAL_US, LEFT_SPAN_US, LEFT_DIRECTION)));
  ledcWrite(RIGHT_PIN, pwmDuty(pulse(right, RIGHT_NEUTRAL_US, RIGHT_SPAN_US, RIGHT_DIRECTION)));
}

void stopMotion() {
  playing = false;
  remoteActive = false;
  if (ready) drive(0, 0);
}

bool readSpeed(const char *& cursor, int & speed) {
  if (*cursor++ != ' ') return false;
  const char * digit = cursor;
  if (*digit == '-' || *digit == '+') ++digit;
  if (*digit < '0' || *digit > '9') return false;
  char * end;
  long number = strtol(cursor, &end, 10);
  if (number < -100 || number > 100) return false;
  speed = int(number);
  cursor = end;
  return true;
}

void processLine(const char * line) {
  if (strcmp(line, "STOP") == 0) {
    stopMotion();
    Serial.println("OK STOP");
    return;
  }
  if (!ready) { Serial.println("ERR PWM"); return; }
  if (strcmp(line, "PING") == 0) {
    lastSeen = millis();
    Serial.println("${FIRMWARE_SIGNATURE}");
    return;
  }
  if (strcmp(line, "RUN") == 0) {
    stopMotion();
    if (PROGRAM[0].durationMs != 0) {
      stepIndex = 0;
      playing = true;
      stepStarted = lastSeen = millis();
      drive(PROGRAM[0].left, PROGRAM[0].right);
    }
    Serial.println("OK RUN");
    return;
  }
  if (strncmp(line, "DRIVE", 5) == 0) {
    const char * cursor = line + 5;
    int left, right;
    if (readSpeed(cursor, left) && readSpeed(cursor, right) && *cursor == '\\0') {
      playing = false;
      remoteActive = left != 0 || right != 0;
      lastSeen = millis();
      drive(left, right);
      Serial.println("OK DRIVE");
      return;
    }
  }
  stopMotion();
  Serial.println("ERR COMMAND");
}

void setup() {
  Serial.begin(${SERIAL_BAUD});
  bool leftReady = ledcAttach(LEFT_PIN, PWM_HZ, PWM_BITS);
  bool rightReady = ledcAttach(RIGHT_PIN, PWM_HZ, PWM_BITS);
  if (leftReady) ledcWrite(LEFT_PIN, pwmDuty(LEFT_NEUTRAL_US));
  if (rightReady) ledcWrite(RIGHT_PIN, pwmDuty(RIGHT_NEUTRAL_US));
  ready = leftReady && rightReady;
  if (ready) Serial.println("${FIRMWARE_SIGNATURE}");
  else Serial.println("ERR PWM");
}

void loop() {
  uint32_t now = millis();
  if ((remoteActive || playing) && now - lastSeen >= WATCHDOG_MS) {
    stopMotion();
    Serial.println("STOP WATCHDOG");
  }
  while (playing && now - stepStarted >= PROGRAM[stepIndex].durationMs) {
    stepStarted += PROGRAM[stepIndex].durationMs;
    if (++stepIndex >= STEP_COUNT || PROGRAM[stepIndex].durationMs == 0) {
      stopMotion();
      Serial.println("OK DONE");
    } else drive(PROGRAM[stepIndex].left, PROGRAM[stepIndex].right);
  }
  // Process bounded chunks so serial floods cannot starve timing or watchdog checks.
  for (size_t budget = 0; budget < 64 && Serial.available(); ++budget) {
    char byte = char(Serial.read());
    if (byte == '\\n') {
      input[inputLength] = '\\0';
      if (!discardLine && inputLength) processLine(input);
      inputLength = 0;
      discardLine = false;
    } else if (byte != '\\r' && !discardLine) {
      if (byte < 32 || byte > 126 || inputLength >= sizeof(input) - 1) {
        discardLine = true;
        stopMotion();
        Serial.println("ERR FRAME");
      } else input[inputLength++] = byte;
    }
  }
}
`;
}
