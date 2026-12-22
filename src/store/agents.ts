"use client";

import { toast } from "sonner";
import { create } from "zustand";
import {
  deleteCustomAgent as deleteCustomAgentRemote,
  deleteSkill as deleteSkillRemote,
  deleteUserInstruction as deleteUserInstructionRemote,
  loadCustomAgents as loadCustomAgentsRemote,
  loadSkills as loadSkillsRemote,
  loadUserInstructions as loadUserInstructionsRemote,
  saveCustomAgent,
  saveSkill,
  saveUserInstruction,
  setInstructionActive as setInstructionActiveRemote,
} from "#lib/agent-repository";
import { getTursoConfig } from "#lib/turso";
import { runMigrations } from "#lib/turso-repository";
import type { CustomAgent, Skill, UserInstruction } from "#lib/types/chat";

function isTursoConfigured(): boolean {
  return getTursoConfig() !== null;
}

const instructionToggleSeq = new Map<string, number>();

function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export type AgentsState = {
  // Data
  userInstructions: UserInstruction[];
  skills: Skill[];
  customAgents: CustomAgent[];

  // Active selections
  activeSkillId: string | null;
  activeAgentId: string | null;

  // Loading
  isLoaded: boolean;
  isLoading: boolean;
  error: string | null;

  // Actions
  loadFromTurso: () => Promise<void>;

  // Instructions CRUD
  createInstruction: (name: string, content: string) => void;
  updateInstruction: (
    id: string,
    updates: Partial<Pick<UserInstruction, "name" | "content">>,
  ) => void;
  deleteInstruction: (id: string) => void;
  setInstructionActive: (id: string, isActive: boolean) => void;

  // Skills CRUD
  createSkill: (name: string, description: string, content: string) => void;
  updateSkill: (
    id: string,
    updates: Partial<Pick<Skill, "name" | "description" | "content">>,
  ) => void;
  deleteSkill: (id: string) => void;
  activateSkill: (id: string) => void;
  deactivateSkill: () => void;

  // Custom Agents CRUD
  createCustomAgent: (name: string, description: string, content: string) => void;
  updateCustomAgent: (
    id: string,
    updates: Partial<Pick<CustomAgent, "name" | "description" | "content">>,
  ) => void;
  deleteCustomAgent: (id: string) => void;
  activateAgent: (id: string) => void;
  deactivateAgent: () => void;

  // Helpers
  getActiveInstructionContent: () => string | null;
  getActiveSkillContent: () => string | null;
  getActiveAgentContent: () => string | null;
};

export const useAgentsStore = create<AgentsState>((set, get) => ({
  userInstructions: [],
  skills: [],
  customAgents: [],
  activeSkillId: null,
  activeAgentId: null,
  isLoaded: false,
  isLoading: false,
  error: null,

  loadFromTurso: async () => {
    if (!isTursoConfigured()) {
      set({ isLoaded: true, isLoading: false });
      return;
    }

    set({ isLoading: true, error: null });

    try {
      await runMigrations();

      const [userInstructions, skills, customAgents] = await Promise.all([
        loadUserInstructionsRemote(),
        loadSkillsRemote(),
        loadCustomAgentsRemote(),
      ]);

      set({
        userInstructions,
        skills,
        customAgents,
        isLoaded: true,
        isLoading: false,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to load agents";
      set({ error: message, isLoaded: true, isLoading: false });
    }
  },

  // ─── Instructions ───────────────────────────────────

  createInstruction: (name, content) => {
    const now = new Date();
    const instruction: UserInstruction = {
      id: createId("instr"),
      name,
      content,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    set((state) => ({
      userInstructions: [instruction, ...state.userInstructions],
    }));

    if (isTursoConfigured()) {
      void saveUserInstruction(instruction);
    }
  },

  updateInstruction: (id, updates) => {
    set((state) => {
      const next = state.userInstructions.map((i) =>
        i.id === id ? { ...i, ...updates, updatedAt: new Date() } : i,
      );

      if (isTursoConfigured()) {
        const updated = next.find((i) => i.id === id);
        if (updated) {
          void saveUserInstruction(updated);
        }
      }

      return { userInstructions: next };
    });
  },

  deleteInstruction: (id) => {
    set((state) => ({
      userInstructions: state.userInstructions.filter((i) => i.id !== id),
    }));

    if (isTursoConfigured()) {
      void deleteUserInstructionRemote(id);
    }
  },

  /** Toggles an instruction's active flag and rolls back if persistence fails. */
  setInstructionActive: (id, isActive) => {
    const previous = get().userInstructions.find((i) => i.id === id)?.isActive;
    if (previous === undefined || previous === isActive) {
      return;
    }

    const seq = (instructionToggleSeq.get(id) ?? 0) + 1;
    instructionToggleSeq.set(id, seq);

    set((state) => ({
      userInstructions: state.userInstructions.map((i) => (i.id === id ? { ...i, isActive } : i)),
    }));

    if (isTursoConfigured()) {
      void setInstructionActiveRemote(id, isActive).catch((error) => {
        if (instructionToggleSeq.get(id) !== seq) {
          return;
        }
        const message = error instanceof Error ? error.message : "Unexpected error";
        set((state) => ({
          userInstructions: state.userInstructions.map((i) =>
            i.id === id ? { ...i, isActive: previous } : i,
          ),
        }));
        toast.error("Failed to update instruction", { description: message });
      });
    }
  },

  // ─── Skills ─────────────────────────────────────────

  createSkill: (name, description, content) => {
    const now = new Date();
    const skill: Skill = {
      id: createId("skill"),
      name,
      description,
      content,
      createdAt: now,
      updatedAt: now,
    };

    set((state) => ({
      skills: [skill, ...state.skills],
    }));

    if (isTursoConfigured()) {
      void saveSkill(skill);
    }
  },

  updateSkill: (id, updates) => {
    set((state) => {
      const next = state.skills.map((s) =>
        s.id === id ? { ...s, ...updates, updatedAt: new Date() } : s,
      );

      if (isTursoConfigured()) {
        const updated = next.find((s) => s.id === id);
        if (updated) {
          void saveSkill(updated);
        }
      }

      return { skills: next };
    });
  },

  deleteSkill: (id) => {
    set((state) => ({
      skills: state.skills.filter((s) => s.id !== id),
      activeSkillId: state.activeSkillId === id ? null : state.activeSkillId,
    }));

    if (isTursoConfigured()) {
      void deleteSkillRemote(id);
    }
  },

  activateSkill: (id) => {
    set({ activeSkillId: id });
  },

  deactivateSkill: () => {
    set({ activeSkillId: null });
  },

  // ─── Custom Agents ──────────────────────────────────

  createCustomAgent: (name, description, content) => {
    const now = new Date();
    const agent: CustomAgent = {
      id: createId("agent"),
      name,
      description,
      content,
      createdAt: now,
      updatedAt: now,
    };

    set((state) => ({
      customAgents: [agent, ...state.customAgents],
    }));

    if (isTursoConfigured()) {
      void saveCustomAgent(agent);
    }
  },

  updateCustomAgent: (id, updates) => {
    set((state) => {
      const next = state.customAgents.map((a) =>
        a.id === id ? { ...a, ...updates, updatedAt: new Date() } : a,
      );

      if (isTursoConfigured()) {
        const updated = next.find((a) => a.id === id);
        if (updated) {
          void saveCustomAgent(updated);
        }
      }

      return { customAgents: next };
    });
  },

  deleteCustomAgent: (id) => {
    set((state) => ({
      customAgents: state.customAgents.filter((a) => a.id !== id),
      activeAgentId: state.activeAgentId === id ? null : state.activeAgentId,
    }));

    if (isTursoConfigured()) {
      void deleteCustomAgentRemote(id);
    }
  },

  activateAgent: (id) => {
    set({ activeAgentId: id });
  },

  deactivateAgent: () => {
    set({ activeAgentId: null });
  },

  // ─── Helpers ────────────────────────────────────────

  /** Returns the joined content of all active non-empty user instructions, or null. */
  getActiveInstructionContent: () => {
    const contents = get()
      .userInstructions.filter((i) => i.isActive && i.content)
      .map((i) => i.content);
    return contents.length > 0 ? contents.join("\n\n") : null;
  },

  getActiveSkillContent: () => {
    const state = get();
    if (!state.activeSkillId) return null;
    const skill = state.skills.find((s) => s.id === state.activeSkillId);
    return skill?.content ?? null;
  },

  getActiveAgentContent: () => {
    const state = get();
    if (!state.activeAgentId) return null;
    const agent = state.customAgents.find((a) => a.id === state.activeAgentId);
    return agent?.content ?? null;
  },
}));
