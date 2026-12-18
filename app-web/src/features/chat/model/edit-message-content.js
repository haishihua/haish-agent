import { extractAgentSkillInvocation, withSelectedSkillInstruction } from '../../../core/agent-settings.js';
import { composePathReferenceDraft } from './path-references.js';

// Edit-and-resend uses the exact same transport convention as the composer:
// a selected skill (or a typed /skill prompt) becomes the transport-only
// "Use the <name> skill." prefix. Path references keep their existing place at
// the front of the prompt, matching composePathReferenceDraft.
export function composeEditedMessage({ draft = '', references = [], selectedSkillName = '', skills = [] } = {}) {
  const trimmed = String(draft || '').trim();
  if (selectedSkillName) {
    const prompt = composePathReferenceDraft(trimmed, references);
    return withSelectedSkillInstruction(prompt, { name: selectedSkillName });
  }
  const invocation = trimmed ? extractAgentSkillInvocation(trimmed, Array.isArray(skills) ? skills : []) : null;
  if (invocation) {
    const prompt = composePathReferenceDraft(String(invocation.prompt || '').trim(), references);
    return withSelectedSkillInstruction(prompt, invocation.skill);
  }
  return composePathReferenceDraft(trimmed, references);
}
