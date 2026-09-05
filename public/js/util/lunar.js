// 农历（阴历）换算 —— 查表法，覆盖 1900 ~ 2100（公历）
// 仅用于界面展示农历日期，不含节假日推算。
// lunarInfo[i] 为逐位二进制编码：bit0 闰月编号、bit1~bit19 逐月大小（大=30天小=29天），见 monthBits。

const lunarInfo = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2, // 1900-1909
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977, // 1910-1919
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970, // 1920-1929
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950, // 1930-1939
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557, // 1940-1949
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0, // 1950-1959
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0, // 1960-1969
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6, // 1970-1979
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570, // 1980-1989
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0, // 1990-1999
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5, // 2000-2009
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930, // 2010-2019
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530, // 2020-2029
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45, // 2030-2039
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0, // 2040-2049
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0, // 2050-2059
  0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4, // 2060-2069
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0, // 2070-2079
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160, // 2080-2089
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252, // 2090-2099
  0x0d520, // 2100
];

const GAN = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];
const ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];
const ZODIAC = ['鼠', '牛', '虎', '兔', '龙', '蛇', '马', '羊', '猴', '鸡', '狗', '猪'];
const MONTH_CN = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊'];
const DAY_CN = ['初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];

const MIN_YEAR = 1900;
const MIN_MONTH = 1;
const MIN_DAY = 31; // 1900-01-31 = 农历 1900-正月初一

/** 农历年总天数（含闰月） */
function lYearDays(y) {
  let sum = 348; // 12 个月 29 天
  for (let i = 0x8000; i > 0x8; i >>= 1) sum += (lunarInfo[y - MIN_YEAR] & i) ? 1 : 0;
  return sum + leapDays(y);
}

/** 该年闰月编号（0 = 无闰月） */
function leapMonth(y) {
  return lunarInfo[y - MIN_YEAR] & 0xf;
}

/** 闰月天数（1 = 30，0 = 29） */
function leapDays(y) {
  if (leapMonth(y)) return (lunarInfo[y - MIN_YEAR] & 0x10000) ? 30 : 29;
  return 0;
}

/** 该年某月（1~12）天数 */
function monthDays(y, m) {
  return (lunarInfo[y - MIN_YEAR] & (0x10000 >> m)) ? 30 : 29;
}

/**
 * 公历 → 农历。入参 y/m/d（月 1~12）。
 * 返回 { year, leap, month, day, cnYear, zodiac, cnMonth, cnDay }；越界/非法返回 null。
 * cnYear 如「丙午」、cnMonth 如「七月」（闰月前缀「闰」）、cnDay 如「初八」。
 */
export function solar2lunar(y, m, d) {
  if (y < MIN_YEAR || y > 2100) return null;
  const base = Date.UTC(1900, 0, 31);
  const target = Date.UTC(y, m - 1, d);
  let offset = Math.round((target - base) / 86400000);
  if (offset < 0) return null;

  let cy = MIN_YEAR;
  let leap = 0;
  let isLeap = false;
  for (;;) {
    const lyd = lYearDays(cy);
    if (offset < lyd) break;
    offset -= lyd;
    cy++;
    if (cy > 2100) return null;
  }
  leap = leapMonth(cy);
  let i;
  for (i = 1; i <= 12; i++) {
    if (leap > 0 && i === leap + 1 && !isLeap) {
      --i;
      isLeap = true;
      const ld = leapDays(cy);
      if (offset < ld) break;
      offset -= ld;
    } else {
      const md = monthDays(cy, i);
      if (offset < md) break;
      offset -= md;
    }
  }
  const normMonth = isLeap ? leap : i;
  const cnYear = GAN[(cy - 4) % 10] + ZHI[(cy - 4) % 12];
  return {
    year: cy, leap: isLeap, month: normMonth, day: offset + 1,
    cnYear, zodiac: ZODIAC[(cy - 4) % 12], cnMonth: cnMonthNamed(normMonth, isLeap), cnDay: DAY_CN[offset],
  };
}

function cnMonthNamed(m, isLeap) {
  // m 1..12；1 正月…11 冬月 12 腊月
  const idx = m - 1;
  return (isLeap ? '闰' : '') + MONTH_CN[idx] + '月';
}