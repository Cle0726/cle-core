/**
 * Metre 空状态引导语题库的类型化访问层。
 *
 * 纯查询模块：导入时不挂载任何全局对象，也不产生任何副作用。
 * 返回的数组均为新数组或只读引用，调用方修改返回值不会影响题库本体。
 */

import { METRE_PROMPTS_DATA } from "./metre-prompts-data.ts";
import type { MetrePromptCategory, MetrePromptsData } from "./metre-prompts-data.ts";

export { METRE_PROMPTS_DATA };
export type { MetrePromptCategory, MetrePromptsData };

/** 句子来源：用户原句或扩写句。 */
export type MetrePromptSource = "user" | "fable";

/** 合并后的单条引导语。 */
export interface MetrePromptEntry {
  /** 所属分类 id。 */
  readonly category: string;
  /** 分类中文名。 */
  readonly zh: string;
  /** 分类英文名。 */
  readonly en: string;
  /** 分类说明；未提供时为 undefined。 */
  readonly note?: string;
  /** 句子来源。 */
  readonly source: MetrePromptSource;
  /** 句子原文（含 [[...]] 关键词标记）。 */
  readonly text: string;
}

/** 题库统计。 */
export interface MetrePromptCounts {
  readonly categories: number;
  readonly user: number;
  readonly fable: number;
  readonly total: number;
}

/** 返回整个题库数据；每次返回新的浅拷贝，修改结果不会影响题库本体。 */
export function getMetrePromptsData(): MetrePromptsData {
  return {
    note: METRE_PROMPTS_DATA.note,
    categories: METRE_PROMPTS_DATA.categories.slice(),
  };
}

/** 返回全部分类（新的浅拷贝，保持原始顺序）。 */
export function getMetrePromptCategories(): readonly MetrePromptCategory[] {
  return METRE_PROMPTS_DATA.categories.slice();
}

/** 按 id 查找分类；未命中返回 undefined。 */
export function getMetrePromptCategoryById(id: string): MetrePromptCategory | undefined {
  return METRE_PROMPTS_DATA.categories.find((category) => category.id === id);
}

/**
 * 展平全部句子。
 *
 * 每个分类内先列 `user` 再列 `fable`，并附带分类与来源信息。
 */
export function listAllMetrePrompts(): MetrePromptEntry[] {
  const entries: MetrePromptEntry[] = [];
  for (const category of METRE_PROMPTS_DATA.categories) {
    const base = {
      category: category.id,
      zh: category.zh,
      en: category.en,
      note: category.note,
    };
    for (const text of category.user) {
      entries.push({ ...base, source: "user", text });
    }
    for (const text of category.fable) {
      entries.push({ ...base, source: "fable", text });
    }
  }
  return entries;
}

/** 统计分类数与各来源句子数。 */
export function countMetrePrompts(): MetrePromptCounts {
  let user = 0;
  let fable = 0;
  for (const category of METRE_PROMPTS_DATA.categories) {
    user += category.user.length;
    fable += category.fable.length;
  }
  return {
    categories: METRE_PROMPTS_DATA.categories.length,
    user,
    fable,
    total: user + fable,
  };
}
