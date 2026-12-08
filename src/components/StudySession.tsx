import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  Volume2,
  VolumeX,
  Eye,
  EyeOff,
  MessageSquare,
  Check,
  RotateCcw,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  Award,
  Keyboard,
  Layers,
  CheckCircle2,
  XCircle,
  Pencil,
  MoreVertical,
  ChevronRight,
  Send,
  GraduationCap,
  Zap,
  Snowflake,
  Copy,
} from 'lucide-react';
import { Vocabulary, UserProgress, QueryDirection, ThaiFontStyle } from '../types/vocab';
import {
  PHASES,
  getDirectionProgress,
  shuffleStudyCards,
  calculateNextReviewDate,
  calculateResetReviewDate,
} from '../utils/leitner';
import { speakThai, isThaiAudioEnabled, setThaiAudioEnabled, type ThaiAudioStatus } from '../utils/thaiAudio';
import { EditVocabModal } from './EditVocabModal';
import { saveStudySession } from '../services/statsService';
import { ToneVisualizer } from './ToneVisualizer';
import { ThaiColorWord } from './ThaiColorWord';
import { ThaiReferenceView } from './ThaiReferenceView';
import { ToneRulesCheatsheet } from './ToneRulesCheatsheet';
import { autocorrectThaiTypingOrder, canonicalizeThaiString, generateRomanizationFromThai, getEffectiveRomanization } from '../utils/thaiTones';
import { THAI_CONSONANTS, CONSONANT_CLASS_CONFIG } from '../data/thaiAlphabet';

export type StudyMode = 'preview_first' | 'skip_preview';
export type StudyDirection = 'de_to_th' | 'both' | 'th_to_de';
export type StudyInputMethod = 'typing' | 'flashcard';

export interface StudyCardItem {
  vocab: Vocabulary;
  progress?: UserProgress;
  direction?: QueryDirection;
}

interface StudySessionProps {
  cards: StudyCardItem[];
  mode: StudyMode;
  direction: StudyDirection;
  inputMethod?: StudyInputMethod;
  onFinish: () => void;
  onAnswer: (vocabId: string, isCorrect: boolean, direction: QueryDirection) => Promise<UserProgress>;
  defaultHideRomanization?: boolean;
  onToggleHideRomanization?: (val: boolean) => void;
  acceptRomanizationTyping?: boolean;
  onUpdateVocab?: (id: string, updatedData: Partial<Omit<Vocabulary, 'id' | 'createdAt'>>) => Promise<void>;
  existingLessons?: string[];
  colorCodingEnabled?: boolean;
  fontStyle?: ThaiFontStyle;
  audioEnabled?: boolean;
  onToggleAudioEnabled?: (val: boolean) => void;
  isVacationMode?: boolean;
}

function normalizeGerman(str: string): string {
  return str
    .toLowerCase()
    .trim()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?"'«»]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeRomanization(str: string): { spaced: string; collapsed: string } {
  const base = str
    .toLowerCase()
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u02B0-\u02FF\u00B4]/g, '') // strip accent marks and standalone phonetic tone symbols
    .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?"'«»]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    spaced: base,
    collapsed: base.replace(/\s+/g, ''),
  };
}

const THAI_POLITE_PARTICLES_REGEX = /\s*(?:นะครับผม|นะครับ|นะคับ|นะคะ|นะค่ะ|ครับผม|คับผม|ครับ|คับ|ค่ะ|คะ|ค่า|ขา)$/;
const THAI_INLINE_POLITE_REGEX = /\s*(?:นะครับผม|นะครับ|นะคับ|นะคะ|นะค่ะ|ครับผม|คับผม|ครับ|คับ|ค่ะ|คะ)(?=\s|$)/g;
const ROMAN_POLITE_PARTICLES_REGEX = /(?:nakhrab|nakhrap|nakrab|nakrap|nakhrub|nakhrup|nakrub|nakrup|khrabphom|khrapphom|krabphom|krapphom|khrabpom|krabpom|nakhaa|nakaa|nakha|naka|khrab|khrap|krab|krap|khrub|khrup|krub|krup|khub|kub|khaa|kaa|khah|kah|kha|ka|ha|hah)$/;

function isThaiPoliteOnly(str: string): boolean {
  return /^(?:นะครับผม|นะครับ|นะคับ|นะคะ|นะค่ะ|ครับผม|คับผม|ครับ|คับ|ค่ะ|คะ|ค่า|ขา)$/.test(str.trim());
}

function stripThaiPolite(str: string): string {
  const trimmed = str.trim();
  if (isThaiPoliteOnly(trimmed)) return '';
  return trimmed.replace(THAI_POLITE_PARTICLES_REGEX, '').trim();
}

function stripAllThaiPolite(str: string): string {
  const strippedEnd = stripThaiPolite(str);
  return strippedEnd.replace(THAI_INLINE_POLITE_REGEX, '').replace(/\s+/g, ' ').trim();
}

function isRomanPoliteOnly(str: string): boolean {
  return /^(?:nakhrab|nakhrap|nakrab|nakrap|nakhrub|nakhrup|nakrub|nakrup|khrabphom|khrapphom|krabphom|krapphom|khrabpom|krabpom|nakhaa|nakaa|nakha|naka|khrab|khrap|krab|krap|khrub|khrup|krub|krup|khub|kub|khaa|kaa|khah|kah|kha|ka|ha|hah)$/.test(str);
}

function stripRomanPolite(collapsed: string): string {
  if (isRomanPoliteOnly(collapsed)) return '';
  return collapsed.replace(ROMAN_POLITE_PARTICLES_REGEX, '');
}

function simplifyRoman(col: string): string {
  return col
    .replace(/sawa[tds]?dee/g, 'sawasdee')
    .replace(/khop|khob|kop|kob/g, 'khop')
    .replace(/ch/g, 'j')
    .replace(/ph/g, 'p')
    .replace(/th/g, 't')
    .replace(/kh/g, 'k')
    .replace(/bp/g, 'p')
    .replace(/dt/g, 't')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/ae/g, 'e');
}

// 1st-person Thai pronouns ("ich"):
// ผม (phom - male), ฉัน (chan - female/informal), ดิฉัน (dichan - formal female), หนู (nuu - junior/female)
const THAI_FIRST_PERSON_PRONOUNS_REGEX = /^(?:ผม|ฉัน|ดิฉัน|หนู)$/;
const ROMAN_FIRST_PERSON_PRONOUNS = new Set([
  'phom',
  'phomm',
  'pom',
  'pomm',
  'chan',
  'chann',
  'chun',
  'tshan',
  'tschan',
  'dichan',
  'dichann',
  'dichun',
  'ditshan',
  'ditschan',
  'nu',
  'nuu',
]);

function isThaiFirstPersonPronounOnly(str: string): boolean {
  return THAI_FIRST_PERSON_PRONOUNS_REGEX.test(str.trim());
}

function isRomanFirstPersonPronounOnly(col: string): boolean {
  return ROMAN_FIRST_PERSON_PRONOUNS.has(col.trim().toLowerCase());
}

/**
 * Normalizes 1st person pronouns in Thai script to a canonical placeholder '@@PRON_1ST@@'
 * Handles standalone occurrences or within compound phrases (e.g. "ผมชื่อ" -> "@@PRON_1ST@@ชื่อ", "ของผม" -> "ของ@@PRON_1ST@@")
 */
function normalizeThaiPronouns(str: string): string {
  if (!str) return '';
  return str.replace(/(?:ดิฉัน|ฉัน|ผม|หนู)/g, '@@PRON_1ST@@');
}

/**
 * Normalizes 1st person pronouns in Romanization to '@@PRON_1ST@@'
 */
function normalizeRomanPronouns(col: string): string {
  if (!col) return '';
  return col.replace(/(?:di[- ]?ts?chan|di[- ]?chun|dichann?|dichun|dits?chan|phomm?|pomm?|ts?chan|chann?|chun)/gi, '@@PRON_1ST@@');
}

/**
 * Strips dummy base consonant 'อ' from isolated vowels or tone marks
 * e.g. "อิ" -> "ิ", "อี" -> "ี", "เอ" -> "เ", "แอ" -> "แ", "โอ" -> "โ", "อัว" -> "ัว", "อั" -> "ั", "อ่" -> "่"
 */
function stripDummyConsonantO(str: string): string {
  if (!str) return '';
  // 1. Leading vowel + อ -> leading vowel (e.g. เอ -> เ, แอ -> แ, โอ -> โ, เอา -> เา)
  let s = str.replace(/^([เแโใไ])อ(?=[ะาำ\u0E30-\u0E3A\u0E47-\u0E4E]|$)/g, '$1');
  // 2. Standalone อ followed by vowel mark or tone mark or compound vowel (e.g. อิ -> ิ, อี -> ี, อั -> ั, อัว -> ัว, อ่ -> ่)
  s = s.replace(/^อ(?=[\u0E30-\u0E3A\u0E47-\u0E4Eัว])/g, '');
  return s;
}

function stripSaraPrefix(str: string): string {
  if (!str) return '';
  return str.replace(/^สระ\s*/, '');
}

function normalizeVowelInput(str: string): string {
  return stripDummyConsonantO(stripSaraPrefix(str));
}

function isThaiEquivalentMatch(userStr: string, targetStr: string): boolean {
  if (!userStr || !targetStr) return false;

  // 1. Both are 1st person pronouns alone (ผม vs ฉัน vs ดิฉัน)
  if (isThaiFirstPersonPronounOnly(userStr) && isThaiFirstPersonPronounOnly(targetStr)) {
    return true;
  }

  // 2. Both are polite particles alone (ครับ vs ค่ะ / คะ / etc.)
  if (isThaiPoliteOnly(userStr) && isThaiPoliteOnly(targetStr)) {
    return true;
  }

  // 3. Pronoun + polite particle combo alone (e.g. ผมครับ vs ฉันค่ะ)
  const uCore = stripThaiPolite(userStr);
  const tCore = stripThaiPolite(targetStr);

  if (
    isThaiFirstPersonPronounOnly(uCore || userStr) &&
    isThaiFirstPersonPronounOnly(tCore || targetStr)
  ) {
    return true;
  }

  // 4. Exact core match after stripping polite particles
  if (uCore && tCore && uCore === tCore) return true;
  if (uCore && uCore === targetStr) return true;
  if (tCore && userStr === tCore) return true;

  // 5. Full sentence / phrase match with both pronoun canonicalization and polite stripping (including space-insensitive & mid-phrase polite particles)
  // e.g. "ผมชื่อ..." vs "ฉันชื่อ...", "ของผม" vs "ของฉัน", "ขอโทษครับ ผมมาสาย" vs "ขอโทษค่ะ ฉันมาสาย"
  const uFullClean = stripAllThaiPolite(userStr);
  const tFullClean = stripAllThaiPolite(targetStr);

  const uNorm = normalizeThaiPronouns(uCore || userStr);
  const tNorm = normalizeThaiPronouns(tCore || targetStr);
  if (uNorm && tNorm && (uNorm === tNorm || uNorm.replace(/\s+/g, '') === tNorm.replace(/\s+/g, ''))) {
    return true;
  }

  const uCleanNorm = normalizeThaiPronouns(uFullClean || userStr);
  const tCleanNorm = normalizeThaiPronouns(tFullClean || targetStr);
  if (
    uCleanNorm &&
    tCleanNorm &&
    (uCleanNorm === tCleanNorm || uCleanNorm.replace(/\s+/g, '') === tCleanNorm.replace(/\s+/g, ''))
  ) {
    return true;
  }

  const uRawNorm = normalizeThaiPronouns(userStr);
  const tRawNorm = normalizeThaiPronouns(targetStr);
  if (
    uRawNorm &&
    tRawNorm &&
    (uRawNorm === tRawNorm || uRawNorm.replace(/\s+/g, '') === tRawNorm.replace(/\s+/g, ''))
  ) {
    return true;
  }

  // 6. Vowel or tone diacritic representation with/without dummy consonant อ or "สระ" prefix
  // e.g. "อิ" vs "ิ" vs "สระอิ", "เอ" vs "เ" vs "สระเอ", "อัว" vs "ัว", "อั" vs "ั", "อ่" vs "่"
  const uVowel = normalizeVowelInput(uCore || userStr);
  const tVowel = normalizeVowelInput(tCore || targetStr);
  if (uVowel && tVowel && uVowel === tVowel) return true;
  if (uVowel && uVowel === targetStr) return true;
  if (tVowel && userStr === tVowel) return true;

  return false;
}

function isRomanEquivalentMatch(userCol: string, targetCol: string): boolean {
  if (!userCol || !targetCol) return false;

  // 1. Both are 1st person pronouns alone (phom vs chan vs dichan)
  if (isRomanFirstPersonPronounOnly(userCol) && isRomanFirstPersonPronounOnly(targetCol)) {
    return true;
  }

  // 2. Both are polite particles alone (khrab vs kha)
  if (isRomanPoliteOnly(userCol) && isRomanPoliteOnly(targetCol)) {
    return true;
  }

  // 3. Pronoun + polite particle alone
  const uCore = stripRomanPolite(userCol);
  const tCore = stripRomanPolite(targetCol);

  if (
    isRomanFirstPersonPronounOnly(uCore || userCol) &&
    isRomanFirstPersonPronounOnly(tCore || targetCol)
  ) {
    return true;
  }

  if (uCore && tCore) {
    if (uCore === tCore) return true;
    if (simplifyRoman(uCore) === simplifyRoman(tCore)) return true;
  }
  if (uCore && (uCore === targetCol || simplifyRoman(uCore) === simplifyRoman(targetCol))) return true;
  if (tCore && (userCol === tCore || simplifyRoman(userCol) === simplifyRoman(tCore))) return true;

  // 4. Full sentence / phrase match with both pronoun canonicalization and polite stripping
  const uNorm = normalizeRomanPronouns(uCore || userCol);
  const tNorm = normalizeRomanPronouns(tCore || targetCol);
  if (uNorm && tNorm) {
    if (uNorm === tNorm) return true;
    if (simplifyRoman(uNorm) === simplifyRoman(tNorm)) return true;
  }

  const uRawNorm = normalizeRomanPronouns(userCol);
  const tRawNorm = normalizeRomanPronouns(targetCol);
  if (uRawNorm && tRawNorm) {
    if (uRawNorm === tRawNorm) return true;
    if (simplifyRoman(uRawNorm) === simplifyRoman(tRawNorm)) return true;
  }

  return false;
}

export function evaluateInput(
  input: string,
  v: Vocabulary,
  isDeToTh: boolean,
  allowRomanization: boolean
): boolean {
  const trimmed = input.trim();
  if (!trimmed) return false;

  if (isDeToTh) {
    const userThai = canonicalizeThaiString(trimmed);
    const userRom = normalizeRomanization(trimmed);
    const targetThai = canonicalizeThaiString(v.thai);

    // 0. Polite particle & 1st-person pronoun interchangeability (ผม ↔ ฉัน ↔ ดิฉัน and ครับ ↔ ค่ะ)
    const effectiveRomForPronoun = getEffectiveRomanization(v.thai, v.romanization);
    const withoutParenRaw = v.thai.replace(/[\(\[\{（【][^\)\]\}）】]*[\)\]\}）】]/g, ' ').trim();
    const allThaiPronounTargets = [
      targetThai,
      canonicalizeThaiString(withoutParenRaw),
      ...v.thai.split(/[\/,;+&|\n]/).map((s) => canonicalizeThaiString(s)),
      ...withoutParenRaw.split(/[\/,;+&|\n]/).map((s) => canonicalizeThaiString(s)),
    ].filter(Boolean);

    const allRomPronounTargets = effectiveRomForPronoun
      ? [
          normalizeRomanization(effectiveRomForPronoun).collapsed,
          normalizeRomanization(
            effectiveRomForPronoun.replace(/[\(\[\{（【][^\)\]\}）】]*[\)\]\}）】]/g, ' ')
          ).collapsed,
          ...effectiveRomForPronoun
            .split(/[\/,;+&|\n]/)
            .map((s) => normalizeRomanization(s).collapsed),
        ].filter(Boolean)
      : [];

    const userThaiCore = stripThaiPolite(userThai) || userThai;
    const userRomCore = stripRomanPolite(userRom.collapsed) || userRom.collapsed;

    if (
      (isThaiPoliteOnly(userThai) || (allowRomanization && isRomanPoliteOnly(userRom.collapsed))) &&
      (allThaiPronounTargets.some((t) => isThaiPoliteOnly(t)) ||
        allRomPronounTargets.some((r) => isRomanPoliteOnly(r)))
    ) {
      return true;
    }

    if (
      (isThaiFirstPersonPronounOnly(userThaiCore) ||
        (allowRomanization && isRomanFirstPersonPronounOnly(userRomCore))) &&
      (allThaiPronounTargets.some((t) => isThaiFirstPersonPronounOnly(stripThaiPolite(t) || t)) ||
        allRomPronounTargets.some((r) => isRomanFirstPersonPronounOnly(stripRomanPolite(r) || r)))
    ) {
      return true;
    }

    // 1. Check Thai script against full string and any slash/comma/pipe/newline separated alternatives
    const thaiAlternatives = v.thai
      .split(/[\/,;+&|\n]/)
      .map((s) => canonicalizeThaiString(s))
      .filter(Boolean);

    if (
      userThai === targetThai ||
      thaiAlternatives.includes(userThai) ||
      isThaiEquivalentMatch(userThai, targetThai) ||
      thaiAlternatives.some((alt) => isThaiEquivalentMatch(userThai, alt))
    ) {
      return true;
    }

    // Check without parentheses/brackets: e.g. "น้ำหนักเกิน (คำนาม)" -> "น้ำหนักเกิน"
    const withoutParentheses = v.thai
      .replace(/[\(\[\{（【][^\)\]\}）】]*[\)\]\}）】]/g, ' ')
      .trim();
    const canonWithoutParen = canonicalizeThaiString(withoutParentheses);
    if (canonWithoutParen) {
      const parenAlternatives = canonWithoutParen
        .split(/[\/,;+&|\n]/)
        .map(canonicalizeThaiString)
        .filter(Boolean);
      if (
        userThai === canonWithoutParen ||
        parenAlternatives.includes(userThai) ||
        isThaiEquivalentMatch(userThai, canonWithoutParen) ||
        parenAlternatives.some((alt) => isThaiEquivalentMatch(userThai, alt))
      ) {
        return true;
      }
    }

    // Also check content inside parentheses: e.g. "ก (ก ไก่)" -> accepts "ก ไก่"
    const insideParenMatch = v.thai.match(/[\(\[\{（【]([^\)\]\}）】]+)[\)\]\}）】]/);
    if (insideParenMatch) {
      const canonInside = canonicalizeThaiString(insideParenMatch[1]);
      if (
        canonInside &&
        (userThai === canonInside || isThaiEquivalentMatch(userThai, canonInside))
      ) {
        return true;
      }
    }

    // 2. Check romanization if permitted
    const effectiveRom = getEffectiveRomanization(v.thai, v.romanization);
    if (allowRomanization && effectiveRom) {
      const romAlternatives = effectiveRom
        .split(/[\/,;+&|\n]/)
        .map((s) => normalizeRomanization(s))
        .filter((r) => Boolean(r.collapsed));

      const fullRom = normalizeRomanization(effectiveRom);

      // Also check without parentheses (e.g. "sà-wàt-dee (kráp)" -> "sà-wàt-dee")
      const romWithoutParentheses = effectiveRom
        .replace(/[\(\[\{（【][^\)\]\}）】]*[\)\]\}）】]/g, ' ')
        .trim();
      const cleanRom = normalizeRomanization(romWithoutParentheses);
      const cleanAlternatives = romWithoutParentheses
        .split(/[\/,;+&|\n]/)
        .map((s) => normalizeRomanization(s))
        .filter((r) => Boolean(r.collapsed));

      const allTargetCols = [
        fullRom.collapsed,
        cleanRom.collapsed,
        ...romAlternatives.map((a) => a.collapsed),
        ...cleanAlternatives.map((a) => a.collapsed),
      ].filter(Boolean);

      // Match either spaced ("sa wat dee") or collapsed ("sawatdee") or with pronoun / polite particle interchangeability
      if (
        userRom.collapsed === fullRom.collapsed ||
        userRom.spaced === fullRom.spaced ||
        userRom.collapsed === cleanRom.collapsed ||
        userRom.spaced === cleanRom.spaced ||
        romAlternatives.some(
          (alt) => alt.collapsed === userRom.collapsed || alt.spaced === userRom.spaced
        ) ||
        cleanAlternatives.some(
          (alt) => alt.collapsed === userRom.collapsed || alt.spaced === userRom.spaced
        ) ||
        allTargetCols.some((tc) => isRomanEquivalentMatch(userRom.collapsed, tc))
      ) {
        return true;
      }
    }

    return false;
  } else {
    // Target is German
    const userGerman = normalizeGerman(trimmed);
    if (!userGerman) return false;

    // Split options by delimiter (e.g., "Hallo / Guten Tag", "gor gài (Huhn) • An: g | Aus: k")
    const rawOptions = v.german.split(/[\/,;|\n•·]/).map((s) => s.trim()).filter(Boolean);
    const candidateVariants = new Set<string>();

    const addVariantForms = (text: string) => {
      const norm = normalizeGerman(text);
      if (!norm) return;
      candidateVariants.add(norm);

      // Support alternative spelling of German umlauts (ae -> a, oe -> o, ue -> u)
      const mapped = norm.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');
      if (mapped) candidateVariants.add(mapped);

      // Check without leading German articles ("der Hund" -> "Hund")
      const withoutArticle = norm.replace(/^(der|die|das|ein|eine|einen|einem|einer)\s+/, '');
      if (withoutArticle && withoutArticle !== norm) {
        candidateVariants.add(withoutArticle);
        candidateVariants.add(withoutArticle.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u'));
      }
    };

    addVariantForms(v.german);
    for (const opt of rawOptions) {
      addVariantForms(opt);
      const strippedParentheses = opt
        .replace(/[\(\[\{（【][^\)\]\}）】]*[\)\]\}）】]/g, ' ')
        .trim();
      if (strippedParentheses) addVariantForms(strippedParentheses);

      // Also extract what is inside all parentheses (e.g. "Huhn" from "gor gài (Huhn)")
      const insideParens = [...opt.matchAll(/[\(\[\{（【]([^\)\]\}）】]+)[\)\]\}）】]/g)];
      for (const m of insideParens) {
        if (m[1]?.trim()) addVariantForms(m[1].trim());
      }
    }

    // For polite particle vocabulary (e.g. ครับ / ค่ะ), also accept common general German labels
    if (isThaiPoliteOnly(canonicalizeThaiString(v.thai)) || (v.romanization && isRomanPoliteOnly(normalizeRomanization(v.romanization).collapsed))) {
      candidateVariants.add('bitte');
      candidateVariants.add('danke');
      candidateVariants.add('ja');
      candidateVariants.add('hoflichkeitspartikel');
      candidateVariants.add('hoflichkeitsform');
    }

    // For 1st-person pronoun vocabulary (e.g. ผม / ฉัน / ดิฉัน), also accept general and gendered German forms
    const cleanTargetThaiForPronoun = canonicalizeThaiString(
      v.thai.replace(/[\(\[\{（【][^\)\]\}）】]*[\)\]\}）】]/g, ' ')
    );
    if (
      isThaiFirstPersonPronounOnly(stripThaiPolite(canonicalizeThaiString(v.thai)) || canonicalizeThaiString(v.thai)) ||
      isThaiFirstPersonPronounOnly(stripThaiPolite(cleanTargetThaiForPronoun) || cleanTargetThaiForPronoun) ||
      (v.romanization && isRomanFirstPersonPronounOnly(stripRomanPolite(normalizeRomanization(v.romanization).collapsed) || normalizeRomanization(v.romanization).collapsed)) ||
      /\bich\b/i.test(v.german)
    ) {
      candidateVariants.add('ich');
      candidateVariants.add('ich m');
      candidateVariants.add('ich w');
      candidateVariants.add('ich mannlich');
      candidateVariants.add('ich weiblich');
      candidateVariants.add('ich mann');
      candidateVariants.add('ich frau');
      candidateVariants.add('ich mannlich gesprochen');
      candidateVariants.add('ich weiblich gesprochen');
    }

    // For 1st-person possessives (e.g. ของผม / ของฉัน)
    if (
      v.thai.includes('ของผม') ||
      v.thai.includes('ของฉัน') ||
      /\bmein\b|\bmeine\b/i.test(v.german)
    ) {
      candidateVariants.add('mein');
      candidateVariants.add('meine');
      candidateVariants.add('meiner');
      candidateVariants.add('meines');
      candidateVariants.add('mein mannlich');
      candidateVariants.add('mein weiblich');
    }

    const userWithoutArticle = userGerman.replace(/^(der|die|das|ein|eine|einen|einem|einer)\s+/, '');
    const userUmlautMapped = userGerman.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');
    const userWithoutArticleUmlautMapped = userWithoutArticle.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');

    return (
      candidateVariants.has(userGerman) ||
      candidateVariants.has(userWithoutArticle) ||
      candidateVariants.has(userUmlautMapped) ||
      candidateVariants.has(userWithoutArticleUmlautMapped)
    );
  }
}

interface DiffSegment {
  text: string;
  status: 'match' | 'wrong' | 'neutral';
}

function segmentGraphemes(text: string): string[] {
  if (!text) return [];
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    try {
      const segmenter = new Intl.Segmenter('th', { granularity: 'grapheme' });
      return Array.from(segmenter.segment(text)).map((s) => s.segment);
    } catch {
      // Fallback below
    }
  }
  const matches = text.match(/[\s\S][\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]*/g);
  return matches || Array.from(text);
}

function segmentDiffTokens(text: string, isThaiMode: boolean): string[] {
  if (!text) return [];
  if (!isThaiMode) return segmentGraphemes(text);

  // Keep 1st-person pronouns (ดิฉัน, ฉัน, ผม, หนู) intact as single tokens so equivalent pronouns align green
  const parts = text.split(/(ดิฉัน|ฉัน|ผม|หนู)/g);
  const tokens: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    if (THAI_FIRST_PERSON_PRONOUNS_REGEX.test(part)) {
      tokens.push(part);
    } else {
      tokens.push(...segmentGraphemes(part));
    }
  }
  return tokens;
}

function normalizeLatinChar(ch: string): string {
  return ch
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u02B0-\u02FF\u00B4]/g, '');
}

function computeGraphemeDiff(
  targetText: string,
  userText: string,
  isThaiMode: boolean
): {
  targetSegments: DiffSegment[];
  userSegments: DiffSegment[];
  matchCount: number;
} {
  const targetClusters = segmentDiffTokens(targetText, isThaiMode);
  const userClusters = segmentDiffTokens(userText, isThaiMode);

  const isNeutral = (g: string) =>
    isThaiMode ? /^\s+$/.test(g) : /^[\s\-.,\/#!$%\^&\*;:{}=_`~()?"'«»]+$/.test(g);

  const norm = (g: string) => {
    if (isThaiMode) {
      const canon = canonicalizeThaiString(g);
      return THAI_FIRST_PERSON_PRONOUNS_REGEX.test(canon) ? '@@PRON_1ST@@' : canon;
    }
    return normalizeLatinChar(g);
  };

  const targetActiveIndices: number[] = [];
  targetClusters.forEach((g, idx) => {
    if (!isNeutral(g) && norm(g)) targetActiveIndices.push(idx);
  });

  const userActiveIndices: number[] = [];
  userClusters.forEach((g, idx) => {
    if (!isNeutral(g) && norm(g)) userActiveIndices.push(idx);
  });

  const m = targetActiveIndices.length;
  const n = userActiveIndices.length;

  if (m === 0 || n === 0 || m > 120 || n > 120) {
    return {
      targetSegments: targetClusters.map((text) => ({
        text,
        status: isNeutral(text) ? 'neutral' : 'wrong',
      })),
      userSegments: userClusters.map((text) => ({
        text,
        status: isNeutral(text) ? 'neutral' : 'wrong',
      })),
      matchCount: 0,
    };
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) {
    const tVal = norm(targetClusters[targetActiveIndices[i - 1]]);
    for (let j = 1; j <= n; j++) {
      const uVal = norm(userClusters[userActiveIndices[j - 1]]);
      if (tVal === uVal) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  const targetMatchedActive = new Array<boolean>(m).fill(false);
  const userMatchedActive = new Array<boolean>(n).fill(false);
  let i = m;
  let j = n;
  while (i > 0 && j > 0) {
    const tVal = norm(targetClusters[targetActiveIndices[i - 1]]);
    const uVal = norm(userClusters[userActiveIndices[j - 1]]);
    if (tVal === uVal) {
      targetMatchedActive[i - 1] = true;
      userMatchedActive[j - 1] = true;
      i--;
      j--;
    } else if (dp[i - 1][j] >= dp[i][j - 1]) {
      i--;
    } else {
      j--;
    }
  }

  const targetMatchedCluster = new Set<number>();
  targetActiveIndices.forEach((clusterIdx, activeIdx) => {
    if (targetMatchedActive[activeIdx]) targetMatchedCluster.add(clusterIdx);
  });

  const userMatchedCluster = new Set<number>();
  userActiveIndices.forEach((clusterIdx, activeIdx) => {
    if (userMatchedActive[activeIdx]) userMatchedCluster.add(clusterIdx);
  });

  return {
    targetSegments: targetClusters.map((text, idx) => ({
      text,
      status: isNeutral(text) ? 'neutral' : targetMatchedCluster.has(idx) ? 'match' : 'wrong',
    })),
    userSegments: userClusters.map((text, idx) => ({
      text,
      status: isNeutral(text) ? 'neutral' : userMatchedCluster.has(idx) ? 'match' : 'wrong',
    })),
    matchCount: dp[m][n],
  };
}

function getBestCandidateDiff(
  targetRaw: string,
  userRaw: string,
  isThaiMode: boolean
) {
  const cleanUser = isThaiMode ? canonicalizeThaiString(userRaw) : userRaw.trim();
  const rawTrimmed = isThaiMode ? canonicalizeThaiString(targetRaw) : targetRaw.trim();
  const withoutParens = (isThaiMode
    ? canonicalizeThaiString(targetRaw.replace(/[\(\[\{（【][^\)\]\}）】]*[\)\]\}）】]/g, ' '))
    : targetRaw.replace(/[\(\[\{（【][^\)\]\}）】]*[\)\]\}）】]/g, ' ').trim());

  const candidateSet = new Set<string>();
  if (rawTrimmed) candidateSet.add(rawTrimmed);
  if (withoutParens) candidateSet.add(withoutParens);
  targetRaw.split(/[\/,;+&|\n]/).forEach((part) => {
    const c = isThaiMode ? canonicalizeThaiString(part) : part.trim();
    if (c) candidateSet.add(c);
  });
  if (withoutParens) {
    withoutParens.split(/[\/,;+&|\n]/).forEach((part) => {
      const c = isThaiMode ? canonicalizeThaiString(part) : part.trim();
      if (c) candidateSet.add(c);
    });
  }

  const candidates = Array.from(candidateSet);
  let bestCandidate = rawTrimmed;
  let bestDiff = computeGraphemeDiff(rawTrimmed, cleanUser, isThaiMode);
  let bestScore = -Infinity;

  for (const cand of candidates) {
    const diff = computeGraphemeDiff(cand, cleanUser, isThaiMode);
    const lenDiff = Math.abs(segmentGraphemes(cand).length - segmentGraphemes(cleanUser).length);
    const score = diff.matchCount * 10 - lenDiff + (cand === rawTrimmed ? 0.5 : 0);
    if (diff.matchCount > 0 && score > bestScore) {
      bestScore = score;
      bestCandidate = cand;
      bestDiff = diff;
    }
  }

  return {
    bestCandidate,
    usedFullTarget: bestCandidate === rawTrimmed,
    ...bestDiff,
  };
}

export const StudySession: React.FC<StudySessionProps> = ({
  cards: initialCards,
  mode,
  direction,
  inputMethod = 'typing',
  onFinish,
  onAnswer,
  defaultHideRomanization = false,
  onToggleHideRomanization,
  acceptRomanizationTyping = true,
  onUpdateVocab,
  existingLessons = [],
  colorCodingEnabled = true,
  fontStyle = 'classic',
  audioEnabled,
  onToggleAudioEnabled,
  isVacationMode = false,
}) => {
  // Session queue: intelligently shuffled so opposing directions of the same vocab never appear back-to-back
  const [cardQueue, setCardQueue] = useState<StudyCardItem[]>(() => shuffleStudyCards(initialCards));
  const [currentIndex, setCurrentIndex] = useState(0);
  const [showReferenceModal, setShowReferenceModal] = useState(false);
  const [showCheatsheetModal, setShowCheatsheetModal] = useState(false);

  // Active font class based on user fontStyle preference
  const activeFontClass = useMemo(() => {
    if (fontStyle === 'modern') return 'font-thai-kanit';
    if (fontStyle === 'mixed') {
      return currentIndex % 2 === 0 ? 'font-thai' : 'font-thai-kanit';
    }
    return 'font-thai';
  }, [fontStyle, currentIndex]);

  // Set of task keys (vocabId_direction) that have been answered correctly during this session
  const [masteredTaskKeys, setMasteredTaskKeys] = useState<Set<string>>(new Set());
  const [editingCurrentVocab, setEditingCurrentVocab] = useState(false);

  // Total unique vocabs/directions to master in this session
  const totalUniqueCount = useMemo(() => {
    if (!initialCards || initialCards.length === 0) return 0;
    const taskSet = new Set<string>();
    initialCards.forEach((c, idx) => {
      const dir =
        c.direction ||
        (direction === 'de_to_th'
          ? 'de_to_th'
          : direction === 'th_to_de'
          ? 'th_to_de'
          : idx % 2 === 0
          ? 'de_to_th'
          : 'th_to_de');
      taskSet.add(`${c.vocab.id}_${dir}`);
    });
    return taskSet.size || initialCards.length;
  }, [initialCards, direction]);

  const [currentInputMethod, setCurrentInputMethod] = useState<StudyInputMethod>(inputMethod);
  const [isRevealed, setIsRevealed] = useState(mode === 'preview_first');
  const [hideRomanization, setHideRomanization] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem('thai_hasis_hide_romanization') || localStorage.getItem('phase6_hide_romanization');
      if (stored !== null) return stored === 'true';
    } catch {}
    return defaultHideRomanization;
  });

  // Sync if prop changes
  useEffect(() => {
    setHideRomanization(defaultHideRomanization);
  }, [defaultHideRomanization]);

  const [localAudioEnabled, setLocalAudioEnabled] = useState<boolean>(() =>
    audioEnabled !== undefined ? audioEnabled : isThaiAudioEnabled()
  );

  useEffect(() => {
    if (audioEnabled !== undefined) {
      setLocalAudioEnabled(audioEnabled);
    }
  }, [audioEnabled]);

  const effectiveAudioEnabled = audioEnabled !== undefined ? audioEnabled : localAudioEnabled;

  const handleToggleAudio = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const nextVal = !effectiveAudioEnabled;
    setLocalAudioEnabled(nextVal);
    setThaiAudioEnabled(nextVal);
    if (onToggleAudioEnabled) {
      onToggleAudioEnabled(nextVal);
    }
  };

  const handleToggleRomanization = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const nextVal = !hideRomanization;
    setHideRomanization(nextVal);
    try {
      localStorage.setItem('thai_hasis_hide_romanization', String(nextVal));
    } catch {}
    if (onToggleHideRomanization) {
      onToggleHideRomanization(nextVal);
    }
  };

  const [showExample, setShowExample] = useState(false);
  const [showCardMenu, setShowCardMenu] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<'question' | 'answer' | null>(null);
  const [audioIssueMessage, setAudioIssueMessage] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const cardMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleAudioStatus = (event: Event) => {
      const detail = (event as CustomEvent<ThaiAudioStatus>).detail;
      if (!detail) return;
      if (detail.ok) {
        setAudioIssueMessage(null);
      } else if (detail.reason === 'no_thai_voice') {
        setAudioIssueMessage(
          'Keine Thai-Stimme im Gerät/Browser gefunden. Bitte in den Geräte-Einstellungen unter Sprachausgabe / Bedienungshilfen Thai herunterladen.'
        );
      } else if (detail.reason === 'unsupported') {
        setAudioIssueMessage('Dieser Browser unterstützt keine integrierte Sprachausgabe.');
      } else if (detail.reason === 'autoplay_blocked') {
        setAudioIssueMessage(
          'Tippe einmal auf „Anhören“, um die Audioausgabe in diesem Browser zu aktivieren.'
        );
      } else if (detail.reason === 'playback_failed') {
        setAudioIssueMessage(
          'Audio konnte nicht gestartet werden. Bitte Lautstärke/Stummschalter prüfen und erneut auf „Anhören“ tippen.'
        );
      }
    };
    window.addEventListener('thai-hasis-audio-status', handleAudioStatus);
    return () => window.removeEventListener('thai-hasis-audio-status', handleAudioStatus);
  }, []);

  useEffect(() => {
    setShowCardMenu(false);
    setCopiedTarget(null);
    setAudioIssueMessage(null);
  }, [currentIndex]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyThai = async (target: 'question' | 'answer', e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!vocab?.thai) return;

    const textToCopy = vocab.thai;
    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(textToCopy);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = textToCopy;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.top = '-9999px';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedTarget(target);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedTarget(null);
      }, 1800);
    }
  };

  useEffect(() => {
    if (!showCardMenu) return;
    const handleOutsideClick = (e: MouseEvent | TouchEvent) => {
      if (cardMenuRef.current && !cardMenuRef.current.contains(e.target as Node)) {
        setShowCardMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
    };
  }, [showCardMenu]);

  // Typing state
  const [userInput, setUserInput] = useState('');
  const [isEvaluated, setIsEvaluated] = useState(false);
  const [isTypingCorrect, setIsTypingCorrect] = useState<boolean | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Statistics for session summary
  const [sessionResults, setSessionResults] = useState<{
    correctCount: number;
    incorrectCount: number;
    promotedToPhase6: number;
    reviewedCards: { vocab: Vocabulary; isCorrect: boolean; newPhase: number; direction: QueryDirection }[];
  }>({
    correctCount: 0,
    incorrectCount: 0,
    promotedToPhase6: 0,
    reviewedCards: [],
  });

  const [isSessionComplete, setIsSessionComplete] = useState(false);
  const sessionStartTime = useRef<number>(Date.now());
  const hasSavedSession = useRef<boolean>(false);

  const saveCurrentSession = (updatedResults?: typeof sessionResults) => {
    if (hasSavedSession.current) return;
    const res = updatedResults || sessionResults;
    const totalCards = res.correctCount + res.incorrectCount;
    if (totalCards === 0 && masteredTaskKeys.size === 0) return;

    hasSavedSession.current = true;
    const now = Date.now();
    const duration = Math.max(5, Math.round((now - sessionStartTime.current) / 1000));

    saveStudySession({
      startedAt: new Date(sessionStartTime.current).toISOString(),
      completedAt: new Date(now).toISOString(),
      durationSeconds: duration,
      cardsStudied: Math.max(1, totalCards || masteredTaskKeys.size),
      correctCount: res.correctCount,
      incorrectCount: res.incorrectCount,
      promotedToPhase6Count: res.promotedToPhase6,
      direction,
      inputMethod: currentInputMethod,
    });
  };

  const handleFinishSession = () => {
    saveCurrentSession();
    onFinish();
  };

  const currentItem = cardQueue[currentIndex];
  const vocab = currentItem?.vocab;
  const progress = currentItem?.progress;

  // Determine current card direction: item-specific direction has priority, otherwise based on session direction
  const activeDirection: QueryDirection =
    currentItem?.direction ||
    (direction === 'de_to_th'
      ? 'de_to_th'
      : direction === 'th_to_de'
      ? 'th_to_de'
      : currentIndex % 2 === 0
      ? 'de_to_th'
      : 'th_to_de');

  const isDeToThai = activeDirection === 'de_to_th';
  const otherDirection: QueryDirection = isDeToThai ? 'th_to_de' : 'de_to_th';
  const isTyping = currentInputMethod === 'typing' && isDeToThai;

  const dirProgress = getDirectionProgress(progress, activeDirection);
  const otherDirProgress = getDirectionProgress(progress, otherDirection);
  const currentPhase = dirProgress.phase;

  const currentTaskKey = vocab ? `${vocab.id}_${activeDirection}` : '';

  // Consonant information for Thai alphabet cards (initial sound, final sound, letter name, class)
  const consonantInfo = useMemo(() => {
    if (!vocab?.thai) return null;
    const firstChar = vocab.thai.trim()[0];
    if (!firstChar) return null;
    return THAI_CONSONANTS.find((c) => c.letter === firstChar) || null;
  }, [vocab?.thai]);

  const isAlphabetCard = Boolean(
    vocab?.lesson === 'Alphabet' ||
    vocab?.german.includes('• An:') ||
    (consonantInfo && vocab?.thai && (vocab.thai.includes('(') || vocab.thai.length === 1))
  );

  // Auto-focus input when card changes
  useEffect(() => {
    if (currentInputMethod === 'typing' && !isEvaluated) {
      setTimeout(() => {
        inputRef.current?.focus();
      }, 50);
    }
  }, [currentIndex, currentInputMethod, isEvaluated]);

  const handlePlayAudio = () => {
    if (!effectiveAudioEnabled) return;
    setAudioIssueMessage(null);
    if (vocab?.thai) {
      speakThai(vocab.thai, undefined, 0.95, { force: true });
    }
  };

  const handleEnableAndPlayAudio = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!effectiveAudioEnabled) {
      setLocalAudioEnabled(true);
      setThaiAudioEnabled(true);
      if (onToggleAudioEnabled) {
        onToggleAudioEnabled(true);
      }
    }
    if (vocab?.thai) {
      speakThai(vocab.thai, undefined, 0.95, { force: true });
    }
  };

  const handleReveal = () => {
    setIsRevealed(true);
    if (isTyping) {
      // In typing mode (Deutsch -> Thai): revealing solution immediately brings up
      // the evaluation controls ("Gelten lassen" / "Nicht gewusst"), just like checking an answer!
      setIsEvaluated(true);
      setIsTypingCorrect(false);
    }
    if (isDeToThai) {
      handlePlayAudio();
    }
  };

  // Check typed answer
  const handleCheckTyping = () => {
    if (!vocab) return;
    const isCorrect = evaluateInput(userInput, vocab, isDeToThai, acceptRomanizationTyping);
    setIsTypingCorrect(isCorrect);
    setIsEvaluated(true);
    setIsRevealed(true);
    handlePlayAudio();
  };

  const handleRate = async (isCorrect: boolean) => {
    if (!vocab || isSubmitting) return;
    setIsSubmitting(true);

    try {
      let updated: UserProgress;
      try {
        updated = await onAnswer(vocab.id, isCorrect, activeDirection);
      } catch (answerErr) {
        console.warn('onAnswer error, applying local progress fallback:', answerErr);
        if (isVacationMode && progress) {
          updated = progress;
        } else {
          const curDirProg = getDirectionProgress(progress, activeDirection);
          const nextPhase = isCorrect ? Math.min(6, curDirProg.phase + 1) : 1;
          const now = new Date().toISOString();
          updated = {
            id: `${vocab.id}_fallback`,
            userId: 'local_user',
            vocabId: vocab.id,
            phase: nextPhase,
            nextReviewDate: isCorrect ? calculateNextReviewDate(nextPhase) : calculateResetReviewDate(),
            lastReviewedAt: now,
            updatedAt: now,
            deToTh: activeDirection === 'de_to_th' ? { phase: nextPhase, nextReviewDate: isCorrect ? calculateNextReviewDate(nextPhase) : calculateResetReviewDate(), lastReviewedAt: now } : undefined,
            thToDe: activeDirection === 'th_to_de' ? { phase: nextPhase, nextReviewDate: isCorrect ? calculateNextReviewDate(nextPhase) : calculateResetReviewDate(), lastReviewedAt: now } : undefined,
          } as UserProgress;
        }
      }

      const updatedDirProg = getDirectionProgress(updated, activeDirection);
      const hitPhase6 = isCorrect && updatedDirProg.phase === 6 && currentPhase < 6;

      const isMasteredBefore = masteredTaskKeys.has(currentTaskKey);

      if (isCorrect && !isMasteredBefore) {
        setMasteredTaskKeys((prev) => new Set(prev).add(currentTaskKey));
      }

      setSessionResults((prev) => ({
        correctCount: prev.correctCount + (isCorrect ? 1 : 0),
        incorrectCount: prev.incorrectCount + (!isCorrect ? 1 : 0),
        promotedToPhase6: prev.promotedToPhase6 + (hitPhase6 ? 1 : 0),
        reviewedCards: [
          ...prev.reviewedCards,
          {
            vocab,
            isCorrect,
            newPhase: updatedDirProg.phase,
            direction: activeDirection,
          },
        ],
      }));

      // If answered incorrectly: card re-enters the study queue at the end with the same direction!
      if (!isCorrect) {
        setCardQueue((prev) => [
          ...prev,
          { vocab, progress: updated, direction: activeDirection },
        ]);
      }

      // Check if session is complete:
      const newMasteredCount = (!isMasteredBefore && isCorrect)
        ? masteredTaskKeys.size + 1
        : masteredTaskKeys.size;

      const hasNextInQueue = !isCorrect || (currentIndex + 1 < cardQueue.length);

      if (!hasNextInQueue || newMasteredCount >= totalUniqueCount) {
        saveCurrentSession();
        setIsSessionComplete(true);
      } else {
        setCurrentIndex((i) => i + 1);
        setIsRevealed(mode === 'preview_first');
        setUserInput('');
        setIsEvaluated(false);
        setIsTypingCorrect(null);
        setShowExample(false);
      }
    } catch (err) {
      console.error('Answer recording failed, advancing safely:', err);
      // Failsafe: guarantee that the user never gets stuck on the same card
      if (currentIndex + 1 < cardQueue.length) {
        setCurrentIndex((i) => i + 1);
        setIsRevealed(mode === 'preview_first');
        setUserInput('');
        setIsEvaluated(false);
        setIsTypingCorrect(null);
        setShowExample(false);
      } else {
        setIsSessionComplete(true);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // Keyboard navigation for desktop and external keyboards
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      // Ignore if a modal or card edit is open
      if (showReferenceModal || showCheatsheetModal || editingCurrentVocab || showCardMenu) {
        return;
      }

      // If user is actively typing in the input field before evaluating, input handles Enter
      if (document.activeElement === inputRef.current && !isEvaluated) {
        return;
      }

      if (isTyping) {
        if (isEvaluated && !isSubmitting) {
          if (isTypingCorrect) {
            // Evaluated & Correct: Enter / Space / ArrowRight / '1' -> "Gewusst"
            if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight' || e.key === '1') {
              e.preventDefault();
              handleRate(true);
            }
          } else {
            // Evaluated & Wrong: ArrowLeft / '1' / 'n' -> Nicht gewusst; ArrowRight / '2' / 'g' / Enter -> Gelten lassen
            if (e.key === 'ArrowLeft' || e.key === '1' || e.key.toLowerCase() === 'n') {
              e.preventDefault();
              handleRate(false);
            } else if (e.key === 'ArrowRight' || e.key === '2' || e.key.toLowerCase() === 'g' || e.key === 'Enter') {
              e.preventDefault();
              handleRate(true);
            }
          }
        }
      } else {
        // Flashcard mode (not typing)
        if (!isRevealed) {
          // Space or Enter or ArrowDown -> Reveal answer
          if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowDown') {
            e.preventDefault();
            handleReveal();
          }
        } else if (!isSubmitting) {
          // Revealed: ArrowLeft / '1' / 'n' -> Nicht gewusst; ArrowRight / '2' / 'g' / Enter / Space -> Gewusst
          if (e.key === 'ArrowLeft' || e.key === '1' || e.key.toLowerCase() === 'n') {
            e.preventDefault();
            handleRate(false);
          } else if (e.key === 'ArrowRight' || e.key === '2' || e.key.toLowerCase() === 'g' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleRate(true);
          }
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [
    isTyping,
    isEvaluated,
    isTypingCorrect,
    isRevealed,
    isSubmitting,
    showReferenceModal,
    showCheatsheetModal,
    editingCurrentVocab,
    showCardMenu,
  ]);

  // Completed Screen
  if (isSessionComplete) {
    return (
      <div className="fixed inset-0 z-50 bg-[#121214] text-white flex flex-col justify-between p-6">
        <div className="max-w-md w-full mx-auto flex-1 flex flex-col justify-center items-center text-center">
          <div className="w-20 h-20 rounded-full bg-[#FF7A00]/20 border border-[#FF7A00]/40 flex items-center justify-center mb-6 text-[#FF7A00]">
            <Award className="w-10 h-10" />
          </div>

          <h2 className="text-2xl font-bold tracking-tight mb-2">Abfrage abgeschlossen!</h2>
          <p className="text-sm text-[#8E8E93] mb-4">
            Du hast alle {totalUniqueCount} {totalUniqueCount === 1 ? 'Vokabel' : 'Vokabeln'} erfolgreich gemeistert.
          </p>
          {isVacationMode && (
            <div className="mb-6 px-3 py-2 rounded-xl bg-sky-500/15 border border-sky-400/35 text-xs text-sky-200 inline-flex items-center gap-1.5">
              <Snowflake className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>Urlaubsmodus aktiv – alle Phasen blieben unverändert eingefroren.</span>
            </div>
          )}
          {!isVacationMode && <div className="mb-4" />}

          <div className="grid grid-cols-3 gap-3 w-full mb-8">
            <div className="bg-[#242426] p-4 rounded-2xl border border-[#323236]">
              <span className="text-2xl font-bold text-emerald-400">
                {sessionResults.correctCount}
              </span>
              <p className="text-xs text-[#8E8E93] mt-1">Gewusst</p>
            </div>
            <div className="bg-[#242426] p-4 rounded-2xl border border-[#323236]">
              <span className="text-2xl font-bold text-rose-400">
                {sessionResults.incorrectCount}
              </span>
              <p className="text-xs text-[#8E8E93] mt-1">Wiederholen</p>
            </div>
            <div className="bg-[#242426] p-4 rounded-2xl border border-[#323236]">
              <span className="text-2xl font-bold text-[#FF7A00]">
                {sessionResults.promotedToPhase6}
              </span>
              <p className="text-xs text-[#8E8E93] mt-1">Langzeit (P6)</p>
            </div>
          </div>

          {/* List of reviewed items */}
          <div className="w-full bg-[#1C1C1E] rounded-2xl p-4 border border-[#2C2C2E] max-h-52 overflow-y-auto text-left mb-6">
            <span className="text-xs font-semibold text-[#8E8E93] uppercase tracking-wider block mb-2">
              Zusammenfassung
            </span>
            <div className="space-y-2">
              {sessionResults.reviewedCards.map((rc, idx) => (
                <div key={idx} className="flex items-center justify-between text-xs py-1.5 border-b border-[#2C2C2E]/60 last:border-none">
                  <div className="flex items-center gap-2 truncate pr-2">
                    <span className="text-[10px] bg-[#242426] text-[#FF7A00] px-1.5 py-0.5 rounded font-mono shrink-0">
                      {rc.direction === 'de_to_th' ? '🇩🇪➔🇹🇭' : '🇹🇭➔🇩🇪'}
                    </span>
                    <span className="font-medium text-white truncate">{rc.vocab.german}</span>
                    <span className="text-[#8E8E93] ml-1 font-thai truncate">{rc.vocab.thai}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                      PHASES[rc.newPhase]?.badgeBg || 'bg-gray-600'
                    }`}>
                      P{rc.newPhase}
                    </span>
                    {rc.isCorrect ? (
                      <span className="text-emerald-400">✓</span>
                    ) : (
                      <span className="text-rose-400">↺</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="max-w-md w-full mx-auto">
          <button
            onClick={handleFinishSession}
            className="w-full py-4 rounded-full bg-[#FF7A00] text-black font-semibold text-base hover:bg-[#FF881A] transition-colors shadow-lg active:scale-[0.99]"
          >
            Fertig
          </button>
        </div>
      </div>
    );
  }

  if (!vocab) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#121214] text-white flex flex-col justify-between pt-[60px] pb-safe px-3 sm:px-5 select-none overflow-hidden h-[100dvh]"
      style={{
        paddingTop: 'calc(max(env(safe-area-inset-top, 0px), 54px) + 10px)',
        paddingBottom: 'calc(max(env(safe-area-inset-bottom, 0px), 20px) + 8px)',
        paddingLeft: 'max(env(safe-area-inset-left, 0px), 12px)',
        paddingRight: 'max(env(safe-area-inset-right, 0px), 12px)',
      }}
      onClick={() => setShowCardMenu(false)}
    >
      {/* Top Bar matching IMG_6357.png */}
      <div className="max-w-md w-full mx-auto">
        <div className="flex items-center justify-between pt-1 pb-2 px-1">
          {/* Phase Number on Left */}
          <span
            className="text-lg font-bold text-[#FF7A00] select-none"
            title={`Aktuelle Richtung (${isDeToThai ? 'DE ➔ TH' : 'TH ➔ DE'}): Phase ${currentPhase}`}
          >
            {currentPhase}
          </span>

          {/* Progress Bar Track in Center */}
          <div className="flex-1 h-1.5 bg-[#2C2C2E] rounded-full overflow-hidden mx-3">
            <div
              className="h-full bg-[#FF7A00] transition-all duration-300 rounded-full"
              style={{
                width: `${totalUniqueCount > 0 ? (masteredTaskKeys.size / totalUniqueCount) * 100 : 0}%`,
              }}
            />
          </div>

          {/* Counter and Close on Right */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <span className="text-xs font-semibold select-none whitespace-nowrap">
              <span className="text-[#FF7A00] font-bold">{masteredTaskKeys.size}</span>
              <span className="text-[#8E8E93]"> / {totalUniqueCount}</span>
            </span>

            <button
              type="button"
              onClick={() => setShowCheatsheetModal(true)}
              className="flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-full bg-amber-400/10 border border-amber-400/30 text-amber-300 hover:bg-amber-400/20 text-xs font-semibold transition-colors cursor-pointer shrink-0"
              title="Tonregeln-Cheatsheet öffnen"
            >
              <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="hidden min-[380px]:inline">Tonregeln</span>
            </button>

            <button
              type="button"
              onClick={() => setShowReferenceModal(true)}
              className="p-1 text-[#8E8E93] hover:text-[#FF7A00] transition-colors cursor-pointer"
              title="Thai-Tafel öffnen"
            >
              <GraduationCap className="w-5 h-5 stroke-[2]" />
            </button>

            <button
              type="button"
              onClick={handleFinishSession}
              className="p-1 text-[#8E8E93] hover:text-white transition-colors cursor-pointer"
              title="Session beenden"
            >
              <X className="w-5 h-5 stroke-[2.2]" />
            </button>
          </div>
        </div>
      </div>

      {/* Single Unified Card matching IMG_6357.png */}
      <div className="max-w-md w-full mx-auto flex-1 min-h-0 flex flex-col my-1">
        <div className="relative bg-[#262628] border border-[#38383A] rounded-3xl p-4 sm:p-5 flex flex-col justify-between flex-1 min-h-[180px] shadow-xl">
          {/* Card Top Row: Flag + optional Vacation badge on left, audio/eye/menu toggles on right */}
          <div className="flex items-center justify-between relative z-40 shrink-0 mb-1">
            <div className="flex items-center gap-2">
              <span
                className="text-2xl select-none"
                title={isDeToThai ? 'Deutsch ➔ Thai' : 'Thai ➔ Deutsch'}
              >
                {isDeToThai ? '🇩🇪' : '🇹🇭'}
              </span>
              {isVacationMode && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/35 text-[10px] font-semibold text-sky-300"
                  title="Urlaubsmodus aktiv: Phasen und Fälligkeiten werden bei dieser Übung nicht verändert"
                >
                  <Snowflake className="w-3 h-3 text-sky-400" />
                  <span>Eingefroren</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {/* Quick 1-Tap Toggle for Thai Audio Pronunciation */}
              <button
                type="button"
                onClick={handleToggleAudio}
                className={`px-2 py-1.5 rounded-full transition-colors cursor-pointer flex items-center justify-center gap-1 ${
                  effectiveAudioEnabled
                    ? 'text-[#FF7A00] bg-[#FF7A00]/15 hover:bg-[#FF7A00]/25'
                    : 'text-amber-300 bg-amber-500/15 border border-amber-500/30 hover:bg-amber-500/25'
                }`}
                title={
                  effectiveAudioEnabled
                    ? 'Aussprache ausschalten (derzeit aktiv)'
                    : 'Aussprache ist stumm – antippen zum Einschalten'
                }
                aria-label={effectiveAudioEnabled ? 'Aussprache ausschalten' : 'Aussprache einschalten'}
              >
                {effectiveAudioEnabled ? (
                  <Volume2 className="w-5 h-5 stroke-[2.2]" />
                ) : (
                  <>
                    <VolumeX className="w-4 h-4 stroke-[2.2]" />
                    <span className="text-[10px] font-semibold">Stumm</span>
                  </>
                )}
              </button>

              {/* Quick 1-Tap Toggle for Romanization / Umschrift */}
              <button
                type="button"
                onClick={handleToggleRomanization}
                className={`p-1.5 rounded-full transition-colors cursor-pointer flex items-center justify-center ${
                  hideRomanization
                    ? 'text-[#8E8E93] bg-[#2C2C2E]/70 hover:text-white hover:bg-[#3A3A3D]'
                    : 'text-[#FF7A00] bg-[#FF7A00]/15 hover:bg-[#FF7A00]/25'
                }`}
                title={hideRomanization ? 'Umschrift einblenden (derzeit verborgen)' : 'Umschrift ausblenden (derzeit sichtbar)'}
              >
                {hideRomanization ? (
                  <EyeOff className="w-5 h-5 stroke-[2.2]" />
                ) : (
                  <Eye className="w-5 h-5 stroke-[2.2]" />
                )}
              </button>

              <div className="relative" ref={cardMenuRef}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowCardMenu((prev) => !prev);
                  }}
                  className="p-2 -mr-1 rounded-full text-[#8E8E93] hover:text-white hover:bg-[#323236] active:bg-[#3E3E42] transition-colors cursor-pointer touch-manipulation flex items-center justify-center"
                  title="Optionen"
                  aria-label="Optionen"
                  aria-expanded={showCardMenu}
                >
                  <MoreVertical className="w-5 h-5" />
                </button>

                {/* 3-dots Dropdown Menu with Backdrop */}
                {showCardMenu && (
                  <>
                    <div
                      className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px]"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowCardMenu(false);
                      }}
                    />
                    <div
                      className="absolute right-0 top-11 z-50 bg-[#1C1C1E] border border-[#3A3A3D] rounded-2xl p-1.5 shadow-2xl min-w-[210px] text-xs space-y-1 animate-in fade-in zoom-in-95 duration-150"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {onUpdateVocab && (
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowCardMenu(false);
                            setEditingCurrentVocab(true);
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[#2C2C2E] text-white transition-colors text-left cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5 text-[#FF7A00]" />
                          <span>Vokabel bearbeiten</span>
                        </button>
                      )}
                      {effectiveAudioEnabled && (
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={(e) => {
                            e.stopPropagation();
                            handlePlayAudio();
                            setShowCardMenu(false);
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[#2C2C2E] text-white transition-colors text-left cursor-pointer"
                        >
                          <Volume2 className="w-3.5 h-3.5 text-[#FF7A00]" />
                          <span>Aussprache abspielen</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleAudio(e);
                          setShowCardMenu(false);
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[#2C2C2E] text-white transition-colors text-left cursor-pointer"
                      >
                        {effectiveAudioEnabled ? (
                          <>
                            <VolumeX className="w-3.5 h-3.5 text-[#8E8E93]" />
                            <span>Aussprache ausschalten</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-3.5 h-3.5 text-[#FF7A00]" />
                            <span>Aussprache einschalten</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleRomanization(e);
                          setShowCardMenu(false);
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[#2C2C2E] text-white transition-colors text-left cursor-pointer"
                      >
                        {hideRomanization ? (
                          <>
                            <Eye className="w-3.5 h-3.5 text-[#FF7A00]" />
                            <span>Umschrift einblenden</span>
                          </>
                        ) : (
                          <>
                            <EyeOff className="w-3.5 h-3.5 text-[#FF7A00]" />
                            <span>Umschrift ausblenden</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          e.stopPropagation();
                          setCurrentInputMethod(currentInputMethod === 'typing' ? 'flashcard' : 'typing');
                          setShowCardMenu(false);
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-[#2C2C2E] text-white transition-colors text-left cursor-pointer"
                      >
                        <Keyboard className="w-3.5 h-3.5 text-[#FF7A00]" />
                        <span>
                          {currentInputMethod === 'typing'
                            ? 'Zu Karteikarte wechseln'
                            : 'Zu Tippen wechseln'}
                        </span>
                      </button>
                      <div className="border-t border-[#2C2C2E] pt-1 px-3 py-1 text-[10px] text-[#8E8E93]">
                        Lektion: {vocab.lesson} | Phase {currentPhase}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Center: The Word (e.g. "Weight" / "Größe / Körpergröße") - smooth scrollable if long */}
          <div className="flex-1 min-h-0 overflow-y-auto touch-scroll overscroll-contain text-center px-2 sm:px-4 py-2 z-10 flex flex-col justify-center">
            {/* Primary Question Prompt */}
            {isDeToThai ? (
              <div>
                <h2 className="text-2xl sm:text-3xl font-medium text-white tracking-wide leading-snug">
                  {vocab.german}
                </h2>
                {consonantInfo && isAlphabetCard && (
                  <div className="mt-2.5 inline-flex flex-wrap items-center justify-center gap-2 px-3 py-1 rounded-xl bg-[#202022] border border-[#323236] text-xs text-[#D1D1D6]">
                    {!hideRomanization && (
                      <>
                        <span className="text-[#8E8E93] text-[11px]">Laut:</span>
                        <span className="font-mono text-amber-300 font-semibold text-[11px]">An: {consonantInfo.initialSound}</span>
                        <span className="text-[#52525B]">·</span>
                        <span className="font-mono text-amber-300 font-semibold text-[11px]">Aus: {consonantInfo.finalSound}</span>
                        <span className="text-[#52525B]">·</span>
                      </>
                    )}
                    <span className={`text-[11px] font-semibold ${CONSONANT_CLASS_CONFIG[consonantInfo.class].colorClass}`}>
                      {CONSONANT_CLASS_CONFIG[consonantInfo.class].labelGerman}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div>
                <h2 className={`text-3xl sm:text-4xl ${activeFontClass} font-medium text-white tracking-normal leading-snug select-text`}>
                  <ThaiColorWord text={vocab.thai} enabled={colorCodingEnabled} />
                </h2>
                {(() => {
                  const displayRom = getEffectiveRomanization(vocab.thai, vocab.romanization);
                  return (
                    <>
                      {!hideRomanization && displayRom && (
                        <p className="text-base text-[#FF7A00] font-medium mt-1.5">
                          {displayRom}
                        </p>
                      )}
                      <div className="flex justify-center mt-2">
                        <ToneVisualizer
                          romanization={displayRom}
                          thai={vocab.thai}
                          compact
                          hideRomanization={hideRomanization}
                        />
                      </div>
                      <div className="flex items-center justify-center gap-2 mt-2.5 flex-wrap">
                        <button
                          type="button"
                          onClick={effectiveAudioEnabled ? handlePlayAudio : handleEnableAndPlayAudio}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer touch-manipulation ${
                            effectiveAudioEnabled
                              ? 'bg-[#323236]/80 hover:bg-[#3E3E42] text-[#D1D1D6] hover:text-white'
                              : 'bg-amber-500/15 border border-amber-500/30 text-amber-300 hover:bg-amber-500/25'
                          }`}
                          title={
                            effectiveAudioEnabled
                              ? 'Aussprache anhören'
                              : 'Ton aktivieren und anhören'
                          }
                          aria-label={effectiveAudioEnabled ? 'Aussprache anhören' : 'Ton aktivieren und anhören'}
                        >
                          {effectiveAudioEnabled ? (
                            <>
                              <Volume2 className="w-3.5 h-3.5 text-[#FF7A00]" />
                              <span>Anhören</span>
                            </>
                          ) : (
                            <>
                              <VolumeX className="w-3.5 h-3.5" />
                              <span>Ton an & hören</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleCopyThai('question', e)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer touch-manipulation ${
                            copiedTarget === 'question'
                              ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                              : 'bg-[#323236]/80 hover:bg-[#3E3E42] text-[#D1D1D6] hover:text-white border border-transparent'
                          }`}
                          title="Thai-Schrift kopieren"
                          aria-label="Thai-Schrift kopieren"
                        >
                          {copiedTarget === 'question' ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Kopiert!</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Thai kopieren</span>
                            </>
                          )}
                        </button>
                      </div>
                      {audioIssueMessage && (
                        <p className="mt-2 text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-xl px-2.5 py-1.5 leading-snug">
                          {audioIssueMessage}
                        </p>
                      )}
                    </>
                  );
                })()}
              </div>
            )}

            {/* Revealed / Evaluated Solution */}
            {isRevealed && (() => {
              const displayRom = getEffectiveRomanization(vocab.thai, vocab.romanization);
              const trimmedUser = userInput.trim();
              const userIsThai = /[ก-๙]/.test(trimmedUser);
              const showWrongDiff = isEvaluated && isTyping && !isTypingCorrect && Boolean(trimmedUser);

              const activeDiff = showWrongDiff
                ? userIsThai
                  ? getBestCandidateDiff(vocab.thai, trimmedUser, true)
                  : displayRom
                  ? getBestCandidateDiff(displayRom, trimmedUser, false)
                  : null
                : null;

              const hasPartialThaiMatch = Boolean(
                showWrongDiff && userIsThai && activeDiff && activeDiff.matchCount > 0
              );
              const hasPartialRomMatch = Boolean(
                showWrongDiff && !userIsThai && activeDiff && activeDiff.matchCount > 0
              );

              return (
                <div className="mt-4 pt-4 border-t border-[#3A3A3D]/70 animate-in fade-in duration-200 space-y-3">
                  {/* 1. Solution & Translation (kept together, highlighted green as the correct part!) */}
                  <div className="rounded-2xl p-3 bg-emerald-500/10 border border-emerald-500/30 text-center">
                    {isDeToThai ? (
                      <div>
                        <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold text-emerald-400 tracking-wider mb-1">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Richtige Lösung</span>
                        </span>
                        <h3 className={`text-3xl sm:text-4xl ${activeFontClass} font-semibold text-white tracking-normal mb-1 select-text`}>
                          {hasPartialThaiMatch && activeDiff ? (
                            activeDiff.usedFullTarget ? (
                              activeDiff.targetSegments.map((seg, idx) => (
                                <span
                                  key={idx}
                                  className={
                                    seg.status === 'match'
                                      ? 'text-emerald-400'
                                      : seg.status === 'wrong'
                                      ? 'text-rose-400 underline decoration-rose-500/70 decoration-2 underline-offset-4'
                                      : 'text-white'
                                  }
                                >
                                  {seg.text}
                                </span>
                              ))
                            ) : (
                              <>
                                {activeDiff.targetSegments.map((seg, idx) => (
                                  <span
                                    key={idx}
                                    className={
                                      seg.status === 'match'
                                        ? 'text-emerald-400'
                                        : seg.status === 'wrong'
                                        ? 'text-rose-400 underline decoration-rose-500/70 decoration-2 underline-offset-4'
                                        : 'text-white'
                                    }
                                  >
                                    {seg.text}
                                  </span>
                                ))}
                                <span className="block text-xs text-[#8E8E93] font-normal mt-1">
                                  ({vocab.thai})
                                </span>
                              </>
                            )
                          ) : (
                            <ThaiColorWord
                              text={vocab.thai}
                              enabled={colorCodingEnabled}
                              className={colorCodingEnabled ? '' : 'text-emerald-300'}
                            />
                          )}
                        </h3>
                        {!hideRomanization && displayRom && (
                          <p className="text-base text-[#FF7A00] font-medium tracking-wide">
                            {hasPartialRomMatch && activeDiff && activeDiff.usedFullTarget
                              ? activeDiff.targetSegments.map((seg, idx) => (
                                  <span
                                    key={idx}
                                    className={
                                      seg.status === 'match'
                                        ? 'text-emerald-400'
                                        : seg.status === 'wrong'
                                        ? 'text-rose-400 underline decoration-rose-500/70 decoration-2 underline-offset-4'
                                        : 'text-[#8E8E93]'
                                    }
                                  >
                                    {seg.text}
                                  </span>
                                ))
                              : displayRom}
                          </p>
                        )}
                        <div className="flex justify-center mt-2">
                          <ToneVisualizer
                            romanization={displayRom}
                            thai={vocab.thai}
                            showHelpIcon
                            hideRomanization={hideRomanization}
                          />
                        </div>
                        {consonantInfo && isAlphabetCard && !hideRomanization && (
                          <div className="mt-2.5 inline-flex flex-wrap items-center justify-center gap-2 px-3 py-1 rounded-xl bg-[#202022] border border-[#323236] text-xs text-[#D1D1D6]">
                            <span className="text-[#8E8E93] text-[11px]">Name:</span>
                            <span className={`${activeFontClass} text-white font-bold`}>{consonantInfo.nameThai}</span>
                            <span className="text-[#52525B]">·</span>
                            <span className="text-[#8E8E93] text-[11px]">An:</span>
                            <span className="font-mono text-amber-300 font-semibold text-[11px]">{consonantInfo.initialSound}</span>
                            <span className="text-[#52525B]">·</span>
                            <span className="text-[#8E8E93] text-[11px]">Aus:</span>
                            <span className="font-mono text-amber-300 font-semibold text-[11px]">{consonantInfo.finalSound}</span>
                            <span className="text-[#52525B]">·</span>
                            <span className={`text-[11px] font-semibold ${CONSONANT_CLASS_CONFIG[consonantInfo.class].colorClass}`}>
                              {CONSONANT_CLASS_CONFIG[consonantInfo.class].labelGerman}
                            </span>
                          </div>
                        )}
                        {/* Audio & Copy buttons for Thai pronunciation and script */}
                        <div className="flex items-center justify-center gap-2.5 mt-2.5">
                          <button
                            type="button"
                            onClick={effectiveAudioEnabled ? handlePlayAudio : handleEnableAndPlayAudio}
                            className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                              effectiveAudioEnabled
                                ? 'bg-[#323236] text-[#D1D1D6] hover:text-white hover:bg-[#3E3E42]'
                                : 'bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                            }`}
                            title={
                              effectiveAudioEnabled
                                ? 'Aussprache anhören'
                                : 'Aussprache deaktiviert (antippen zum Aktivieren & Abspielen)'
                            }
                          >
                            {effectiveAudioEnabled ? (
                              <Volume2 className="w-4 h-4" />
                            ) : (
                              <VolumeX className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleCopyThai('answer', e)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer touch-manipulation ${
                              copiedTarget === 'answer'
                                ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                                : 'bg-[#323236] hover:bg-[#3E3E42] text-[#D1D1D6] hover:text-white border border-transparent'
                            }`}
                            title="Thai-Schrift kopieren"
                            aria-label="Thai-Schrift kopieren"
                          >
                            {copiedTarget === 'answer' ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                                <span>Kopiert!</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Thai kopieren</span>
                              </>
                            )}
                          </button>
                          {isEvaluated && !isTyping && (
                            <span className="text-xl" title={isTypingCorrect ? 'Richtig' : 'Abweichung'}>
                              {isTypingCorrect ? '😊' : '☹️'}
                            </span>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div>
                        <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold text-emerald-400 tracking-wider mb-1">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Richtige Lösung</span>
                        </span>
                        <h3 className="text-2xl sm:text-3xl font-bold text-emerald-300 mb-1">
                          {vocab.german}
                        </h3>
                        {consonantInfo && isAlphabetCard && !hideRomanization && (
                          <div className="mt-2.5 inline-flex flex-wrap items-center justify-center gap-2 px-3 py-1 rounded-xl bg-[#202022] border border-[#323236] text-xs text-[#D1D1D6]">
                            <span className="text-[#8E8E93] text-[11px]">Name:</span>
                            <span className={`${activeFontClass} text-white font-bold`}>{consonantInfo.nameThai}</span>
                            <span className="text-[#52525B]">·</span>
                            <span className="text-[#8E8E93] text-[11px]">An:</span>
                            <span className="font-mono text-amber-300 font-semibold text-[11px]">{consonantInfo.initialSound}</span>
                            <span className="text-[#52525B]">·</span>
                            <span className="text-[#8E8E93] text-[11px]">Aus:</span>
                            <span className="font-mono text-amber-300 font-semibold text-[11px]">{consonantInfo.finalSound}</span>
                            <span className="text-[#52525B]">·</span>
                            <span className={`text-[11px] font-semibold ${CONSONANT_CLASS_CONFIG[consonantInfo.class].colorClass}`}>
                              {CONSONANT_CLASS_CONFIG[consonantInfo.class].labelGerman}
                            </span>
                          </div>
                        )}
                        <div className="flex items-center justify-center gap-3 mt-2">
                          <button
                            type="button"
                            onClick={effectiveAudioEnabled ? handlePlayAudio : handleEnableAndPlayAudio}
                            className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                              effectiveAudioEnabled
                                ? 'bg-[#323236] text-[#D1D1D6] hover:text-white hover:bg-[#3E3E42]'
                                : 'bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                            }`}
                            title={
                              effectiveAudioEnabled
                                ? 'Aussprache anhören'
                                : 'Aussprache deaktiviert (antippen zum Aktivieren & Abspielen)'
                            }
                          >
                            {effectiveAudioEnabled ? (
                              <Volume2 className="w-4 h-4" />
                            ) : (
                              <VolumeX className="w-4 h-4" />
                            )}
                          </button>
                          {isEvaluated && !isTyping && (
                            <span className="text-xl" title={isTypingCorrect ? 'Richtig' : 'Abweichung'}>
                              {isTypingCorrect ? '😊' : '☹️'}
                            </span>
                          )}
                        </div>
                        {audioIssueMessage && (
                          <p className="mt-2 text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-xl px-2.5 py-1.5 leading-snug">
                            {audioIssueMessage}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 2. User's typed input during evaluation (stands BELOW the solution, centered) */}
                  {isEvaluated && isTyping && (
                    <div
                      className={`rounded-2xl p-3 border text-center ${
                        isTypingCorrect
                          ? 'bg-emerald-500/10 border-emerald-500/30'
                          : 'bg-rose-500/10 border-rose-500/30'
                      }`}
                    >
                      <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-xs font-semibold mb-1.5 bg-[#202022] border border-[#3A3A3D]">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#8E8E93]">
                          Deine Eingabe
                        </span>
                        <span className="text-[#8E8E93]">·</span>
                        {isTypingCorrect ? (
                          <span className="text-emerald-400 flex items-center gap-1 font-semibold text-xs">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Richtig</span>
                            <span>😊</span>
                          </span>
                        ) : (
                          <span className="text-rose-400 flex items-center gap-1 font-semibold text-xs">
                            <XCircle className="w-3 h-3" />
                            <span>Abweichung</span>
                            <span>☹️</span>
                          </span>
                        )}
                      </div>

                      <div>
                        <h3
                          className={`${
                            isDeToThai
                              ? `text-3xl sm:text-4xl ${activeFontClass} font-semibold tracking-normal`
                              : 'text-2xl sm:text-3xl font-bold'
                          } break-all mb-0.5 select-text`}
                        >
                          {!trimmedUser ? (
                            <span className="text-rose-400 italic text-base font-normal">
                              (Keine Eingabe)
                            </span>
                          ) : isTypingCorrect ? (
                            <span className="text-emerald-400">{userInput}</span>
                          ) : activeDiff && activeDiff.matchCount > 0 ? (
                            activeDiff.userSegments.map((seg, idx) => (
                              <span
                                key={idx}
                                className={
                                  seg.status === 'match'
                                    ? 'text-emerald-400'
                                    : seg.status === 'wrong'
                                    ? 'text-rose-400 underline decoration-rose-500/70 decoration-2 underline-offset-4'
                                    : 'text-[#8E8E93]'
                                }
                              >
                                {seg.text}
                              </span>
                            ))
                          ) : (
                            <span className="text-rose-400">{userInput}</span>
                          )}
                        </h3>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Example sentence if toggled via the speech bubble button */}
            {showExample && (vocab.exampleThai || vocab.exampleGerman) && (
              <div className="mt-3 p-3 bg-[#1C1C1E] rounded-2xl border border-[#3A3A3D] text-left text-xs space-y-1 animate-in fade-in duration-150">
                {vocab.exampleThai && (
                  <p className="text-white font-thai text-sm">{vocab.exampleThai}</p>
                )}
                {vocab.exampleGerman && (
                  <p className="text-[#8E8E93] italic">{vocab.exampleGerman}</p>
                )}
              </div>
            )}
          </div>

          {/* Right Chevron > inside card matching IMG_6357.png (shown only before reveal) */}
          {!isRevealed && (
            <button
              type="button"
              onClick={handleReveal}
              className="absolute right-3.5 top-1/2 -translate-y-1/2 p-2 text-[#8E8E93] hover:text-white transition-colors cursor-pointer"
              title="Lösung anzeigen"
            >
              <ChevronRight className="w-5 h-5 stroke-[2]" />
            </button>
          )}
        </div>
      </div>

      {/* Bottom Area matching IMG_6357.png: Input row docked above keyboard */}
      <div className="max-w-md w-full mx-auto pt-2 pb-1 sm:pb-3">
        {/* CASE 1: Typing mode, not yet submitted */}
        {isTyping && !isEvaluated && (
          <div className="flex items-center gap-2.5">
            {/* Input Pill Container with Speech bubble button inside */}
            <div className="flex-1 flex items-center bg-[#28282A] border border-[#38383A] focus-within:border-[#FF7A00] rounded-2xl px-2 py-1.5 transition-colors shadow-inner">
                {/* Speech Bubble Icon (Beispielsatz) */}
                <button
                  type="button"
                  onClick={() => setShowExample(!showExample)}
                  className={`p-2 rounded-xl transition-colors ${
                    showExample
                      ? 'bg-[#FF7A00] text-black'
                      : 'bg-[#38383C] text-[#8E8E93] hover:text-white'
                  }`}
                  title="Beispielsatz anzeigen"
                >
                  <MessageSquare className="w-4 h-4" />
                </button>

                {/* Text input */}
                <input
                  ref={inputRef}
                  type="text"
                  value={userInput}
                  onChange={(e) => setUserInput(autocorrectThaiTypingOrder(e.target.value))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleCheckTyping();
                    }
                  }}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  data-form-type="other"
                  data-lpignore="true"
                  aria-autocomplete="none"
                  enterKeyHint="send"
                  inputMode="text"
                  placeholder={
                    acceptRomanizationTyping
                      ? 'Thai oder Lautschrift tippen...'
                      : 'Thai Schriftzeichen tippen...'
                  }
                  className="w-full bg-transparent text-white text-base px-3 py-1 focus:outline-none placeholder-[#71717A] font-thai"
                />
              </div>

              {/* Circular Send / Submit Button matching IMG_6357.png: always clickable, allows submitting empty */}
              <button
                type="button"
                onClick={handleCheckTyping}
                className="w-12 h-12 rounded-full border border-[#FF7A00] bg-[#FF7A00] hover:bg-[#FF881A] text-black shadow-lg shadow-orange-500/20 flex items-center justify-center transition-all active:scale-95 shrink-0 cursor-pointer"
                title="Antwort abschicken"
              >
                <Send className="w-5 h-5 -rotate-45 ml-0.5" />
              </button>
            </div>
        )}

        {/* CASE 2: Typing mode, evaluated */}
        {isTyping && isEvaluated && (
          isTypingCorrect ? (
            /* Vokabel genau so eingegeben wie in der Lösung -> Nur der Button "Gewusst" */
            <button
              type="button"
              onClick={() => handleRate(true)}
              disabled={isSubmitting}
              className="w-full py-4 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white font-semibold text-base shadow-lg shadow-emerald-500/25 transition-all active:scale-[0.99] flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
            >
              <CheckCircle2 className="w-5 h-5 text-white stroke-[2.5]" />
              <span>Gewusst</span>
              <ArrowRight className="w-4 h-4 text-white stroke-[2.5]" />
            </button>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {/* Roter Pfeil: Nicht gewusst / Wiederholen */}
              <button
                type="button"
                onClick={() => handleRate(false)}
                disabled={isSubmitting}
                className="py-4 rounded-full bg-rose-500/15 border border-rose-500/40 text-rose-300 font-semibold text-sm hover:bg-rose-500/25 hover:border-rose-500 transition-colors active:scale-[0.99] flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
              >
                <ArrowLeft className="w-4 h-4 text-rose-400 stroke-[2.5]" />
                <span>Nicht gewusst</span>
              </button>

              {/* Grüner Pfeil: Gelten lassen */}
              <button
                type="button"
                onClick={() => handleRate(true)}
                disabled={isSubmitting}
                className="py-4 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-semibold text-sm hover:bg-emerald-500/25 transition-colors shadow-lg active:scale-[0.99] flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
              >
                <span>Gelten lassen</span>
                <ArrowRight className="w-4 h-4 text-emerald-400 stroke-[2.5]" />
              </button>
            </div>
          )
        )}

        {/* CASE 3: Flashcard mode / Aufdecken-Modus */}
        {!isTyping && !isRevealed && (
          <button
            type="button"
            onClick={handleReveal}
            className="w-full py-4 rounded-full bg-[#FF7A00] text-black font-semibold text-base hover:bg-[#FF881A] transition-colors shadow-lg active:scale-[0.99] flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
          >
            <Eye className="w-4 h-4 text-black" />
            <span>Lösung anzeigen</span>
          </button>
        )}

        {!isTyping && isRevealed && (
          <div className="grid grid-cols-2 gap-3">
            {/* Roter Pfeil: Nicht gewusst */}
            <button
              type="button"
              onClick={() => handleRate(false)}
              disabled={isSubmitting}
              className="py-4 rounded-full bg-rose-500/15 border border-rose-500/40 text-rose-300 font-semibold text-sm hover:bg-rose-500/25 hover:border-rose-500 transition-colors active:scale-[0.99] flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
            >
              <ArrowLeft className="w-4 h-4 text-rose-400 stroke-[2.5]" />
              <span>Nicht gewusst</span>
            </button>

            {/* Grüner Pfeil: Gewusst */}
            <button
              type="button"
              onClick={() => handleRate(true)}
              disabled={isSubmitting}
              className="py-4 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-semibold text-sm hover:bg-emerald-500/25 transition-colors shadow-lg active:scale-[0.99] flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
            >
              <span>Gewusst</span>
              <ArrowRight className="w-4 h-4 text-emerald-400 stroke-[2.5]" />
            </button>
          </div>
        )}
      </div>

      {/* In-Session Edit Vocab Modal */}
      {editingCurrentVocab && vocab && (
        <EditVocabModal
          vocab={vocab}
          isOpen={editingCurrentVocab}
          onClose={() => setEditingCurrentVocab(false)}
          onSave={async (id, data) => {
            if (onUpdateVocab) {
              await onUpdateVocab(id, data);
              // Update in cardQueue
              setCardQueue((prev) =>
                prev.map((item) =>
                  item.vocab.id === id
                    ? {
                        ...item,
                        vocab: {
                          ...item.vocab,
                          ...data,
                        },
                      }
                    : item
                )
              );
            }
          }}
          existingLessons={
            existingLessons.length > 0 ? existingLessons : [vocab.lesson]
          }
        />
      )}

      {/* In-Session Thai Reference & Tone Cheatsheet Modal */}
      {showReferenceModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 pt-safe pb-safe bg-black/85 backdrop-blur-md animate-in fade-in"
          onClick={() => setShowReferenceModal(false)}
        >
          <div
            className="bg-[#1C1C1E] border border-[#3A3A3D] rounded-3xl w-full max-w-md h-[92vh] flex flex-col text-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-3 border-b border-[#2C2C2E] flex items-center justify-between shrink-0 bg-[#1C1C1E]">
              <div className="flex items-center gap-2">
                <GraduationCap className="w-5 h-5 text-[#FF7A00]" />
                <h3 className="text-sm font-bold text-white">Thai-Tafel & Spickzettel</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowReferenceModal(false)}
                className="w-7 h-7 rounded-full bg-[#2C2C2E] flex items-center justify-center text-[#8E8E93] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <ThaiReferenceView
                colorCodingEnabled={colorCodingEnabled}
              />
            </div>
          </div>
        </div>
      )}

      {/* Direct In-Session Tone Rules Cheatsheet Modal */}
      {showCheatsheetModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 pt-safe pb-safe bg-black/85 backdrop-blur-md animate-in fade-in"
          onClick={() => setShowCheatsheetModal(false)}
        >
          <div
            className="bg-[#1C1C1E] border border-[#3A3A3D] rounded-3xl w-full max-w-lg max-h-[92vh] flex flex-col text-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-3 border-b border-[#2C2C2E] flex items-center justify-between shrink-0 bg-[#1C1C1E]">
              <div className="flex items-center gap-2">
                <Zap className="w-5 h-5 text-[#FF7A00]" />
                <h3 className="text-sm font-bold text-white">Tonregeln-Cheatsheet</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCheatsheetModal(false)}
                className="w-7 h-7 rounded-full bg-[#2C2C2E] flex items-center justify-center text-[#8E8E93] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <ToneRulesCheatsheet onClose={() => setShowCheatsheetModal(false)} isModal={true} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
