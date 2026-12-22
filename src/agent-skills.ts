export type AgentSkill = {
  id: string;
  name: string;
  category: string;
  description: string;
  instructions: string;
  recommendedFor: string[];
  sourceUrl?: string;
};

// Curated from the Central's skills for workflows the ZapFlow CRM can support today.
export const AGENT_SKILLS: AgentSkill[] = [];
