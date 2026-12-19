// The host persists order with each section and uses it to replay the prompt.
export function orderedSystemSections(sections) {
  return sections.some(section => !Number.isFinite(section.order))
    ? sections.map((section, order) => ({ ...section, order }))
    : sections
}

// Prepend at assembly time so saved edits also apply to existing sessions.
export function prependSystemInstruction(assembly, text) {
  const sections = (assembly.sections || []).filter(section => section.name !== 'tavern:system-append')
  if (typeof text === 'string' && text.trim()) sections.unshift({ name: 'tavern:system-append', text: text.trim() })
  assembly.sections = orderedSystemSections(sections)
  return assembly
}
