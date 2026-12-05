// Bubbling event the Skills page dispatches when its internal section tab
// (技能 / 插件) changes, so the shell's breadcrumb can mirror it without the
// route itself changing. Declared in its own tiny module (no page imports)
// so shell code can listen for it without statically pulling in the
// lazily-loaded skills page module.
export const SKILLS_SECTION_LABEL_EVENT = "openclaw-skills-section-label";

export type SkillsSectionLabelDetail = {
  /** Breadcrumb label to show instead of the route's default title, or
   * `null` to fall back to the route's default title. */
  label: string | null;
};
