"use client";

import { invoke } from "@tauri-apps/api/core";
import {
  ArrowUpIcon,
  BotIcon,
  BrainIcon,
  ChevronDownIcon,
  FileTextIcon,
  ImageIcon,
  Loader2Icon,
  PaperclipIcon,
  ShrinkIcon,
  SparklesIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useChatWidth } from "#components/chat-width-provider";
import { Button } from "#components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
  ComboboxSeparator,
  ComboboxTrigger,
} from "#components/ui/combobox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "#components/ui/dropdown-menu";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "#components/ui/popover";
import { Textarea } from "#components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "#components/ui/tooltip";
import { systemPromptFromState, useChat } from "#hooks/use-chat";
import { MAX_MESSAGE_LENGTH, useComposerSubmit } from "#hooks/use-composer-submit";
import type { SlashItem } from "#hooks/use-composer-submit.types";
import { loadMemoryEnabled } from "#lib/config";
import {
  buildOutgoingContext,
  estimatePendingTokens,
  estimateTextTokens,
  estimateTokens,
  resolveContextWindow,
} from "#lib/context";
import type { ModelInfo } from "#lib/providers";
import type { Attachment, Message, UserInstruction } from "#lib/types/chat";
import { formatTokenCount } from "#lib/usage";
import { cn } from "#lib/utils";
import { useAgentsStore } from "#store/agents";
import { selectSelectedConversation, useChatStore } from "#store/chat";
import { selectConversationQueue } from "#store/chat-transient";
import { QueuedMessages } from "./queued-messages";

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
const IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const PDF_MIME_TYPE = "application/pdf";
const ACCEPTED_EXTENSIONS = [
  ".pdf",
  ".txt",
  ".csv",
  ".json",
  ".xml",
  ".html",
  ".css",
  ".js",
  ".ts",
  ".tsx",
  ".jsx",
  ".md",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".cfg",
  ".log",
  ".env",
];
const ACCEPTED_FILE_TYPES = ["image/*", PDF_MIME_TYPE, ...ACCEPTED_EXTENSIONS].join(",");

/** Checks whether a file matches the supported image, PDF, or text attachment types. */
function isSupportedFile(file: File): boolean {
  if (
    IMAGE_MIME_TYPES.includes(file.type) ||
    file.type === PDF_MIME_TYPE ||
    file.type.startsWith("text/")
  ) {
    return true;
  }

  const lowerName = file.name.toLowerCase();
  return ACCEPTED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
}

function createAttachmentId(): string {
  return `att-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function extractPdfText(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());

  try {
    return await invoke<string>("extract_pdf_text", { bytes: Array.from(bytes) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return `[Could not read "${file.name}": ${message}]`;
  }
}

async function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error(`Failed to read file: ${file.name}`));
    reader.readAsText(file);
  });
}

async function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error(`Failed to read file: ${file.name}`));
    reader.readAsDataURL(file);
  });
}

async function readFileAsAttachment(file: File): Promise<Attachment> {
  const isImage = IMAGE_MIME_TYPES.includes(file.type);
  const isPdf = file.type === PDF_MIME_TYPE;

  const data = isImage
    ? await readFileAsDataUrl(file)
    : isPdf
      ? await extractPdfText(file)
      : await readFileAsText(file);

  return {
    id: createAttachmentId(),
    name: file.name,
    type: file.type || "application/octet-stream",
    size: file.size,
    data,
  };
}

async function blobToAttachment(blob: Blob, name: string): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      resolve({
        id: createAttachmentId(),
        name,
        type: blob.type || "image/png",
        size: blob.size,
        data: reader.result as string,
      });
    };

    reader.onerror = () => reject(new Error("Failed to read pasted image"));
    reader.readAsDataURL(blob);
  });
}

const THINKING_OPTIONS = [
  { value: "off", label: "Off" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

function ModelSelector() {
  const providers = useChatStore((state) => state.providers);
  const selectedModel = useChatStore((state) => state.selectedModel);
  const setSelectedModel = useChatStore((state) => state.setSelectedModel);
  const refreshProviderModels = useChatStore((state) => state.refreshProviderModels);
  const disabledModels = useChatStore((state) => state.disabledModels);
  const [open, setOpen] = useState(false);
  const [inputValue, setInputValue] = useState("");

  const options = useMemo(
    () =>
      providers.flatMap((provider) => {
        const enabledModels = provider.models.filter(
          (m) => !disabledModels.has(`${provider.id}:${m.id}`),
        );

        return enabledModels.map((model) => ({
          value: `${provider.id}:${model.id}`,
          label: `${provider.label} / ${model.name}`,
          providerId: provider.id,
          modelId: model.id,
          providerName: provider.label,
        }));
      }),
    [providers, disabledModels],
  );

  const providersNeedingRefresh = useMemo(
    () =>
      providers.filter(
        (provider) =>
          provider.models.length === 0 && !provider.isLoadingModels && !provider.modelsError,
      ),
    [providers],
  );

  const selectedValue = `${selectedModel.providerId}:${selectedModel.modelId}`;
  const selectedLabel =
    options.find((option) => option.value === selectedValue)?.label ?? "Select model";
  const isLoading = providers.some((provider) => provider.isLoadingModels);

  const filteredOptions = useMemo(() => {
    if (!inputValue.trim()) return options;
    const lower = inputValue.toLowerCase();
    return options.filter(
      (option) =>
        option.modelId.toLowerCase().includes(lower) ||
        option.providerName.toLowerCase().includes(lower) ||
        option.label.toLowerCase().includes(lower),
    );
  }, [options, inputValue]);

  // Provider IDs that have at least one enabled model
  const visibleProviderIds = useMemo(
    () =>
      providers
        .filter((provider) => filteredOptions.some((option) => option.providerId === provider.id))
        .map((provider) => provider.id),
    [providers, filteredOptions],
  );

  useEffect(() => {
    if (!open) {
      setInputValue("");
      return;
    }

    for (const provider of providersNeedingRefresh) {
      void refreshProviderModels(provider.id);
    }
  }, [open, providersNeedingRefresh, refreshProviderModels]);

  return (
    <Combobox
      value={selectedValue}
      onValueChange={(value) => {
        const option = options.find((o) => o.value === value);
        if (option) {
          setSelectedModel(option.providerId, option.modelId);
        }
      }}
      filter={() => true}
      autoHighlight={false}
      open={open}
      onOpenChange={setOpen}
      onInputValueChange={setInputValue}
    >
      <ComboboxTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 min-w-0 flex-1 gap-1 px-2 text-xs sm:w-48 sm:flex-none"
          >
            {isLoading ? <Loader2Icon className="size-3 shrink-0 animate-spin" /> : null}
            <span className="min-w-0 flex-1 truncate text-left">{selectedLabel}</span>
            <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
          </Button>
        }
      />
      <ComboboxContent>
        <ComboboxInput showTrigger={false} placeholder="Search models..." />
        <ComboboxList>
          {providers.length === 0 ? (
            <ComboboxEmpty>No providers configured</ComboboxEmpty>
          ) : (
            visibleProviderIds.map((providerId, index) => {
              const provider = providers.find((p) => p.id === providerId);
              if (!provider) return null;
              const providerOptions = filteredOptions.filter(
                (option) => option.providerId === providerId,
              );

              if (provider.isLoadingModels && provider.models.length === 0) {
                return (
                  <ComboboxEmpty key={providerId}>
                    <Loader2Icon className="mr-2 size-4 animate-spin" />
                    Loading models...
                  </ComboboxEmpty>
                );
              }

              if (provider.modelsError) {
                return (
                  <ComboboxEmpty key={providerId}>Error: {provider.modelsError}</ComboboxEmpty>
                );
              }

              return (
                <Fragment key={providerId}>
                  <ComboboxGroup>
                    <ComboboxLabel>{provider.label}</ComboboxLabel>
                    {providerOptions.map((option) => (
                      <ComboboxItem key={option.value} value={option.value}>
                        {option.modelId}
                      </ComboboxItem>
                    ))}
                  </ComboboxGroup>
                  {index < visibleProviderIds.length - 1 && <ComboboxSeparator />}
                </Fragment>
              );
            })
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

function ThinkingSelector() {
  const thinkingLevel = useChatStore((state) => state.thinkingLevel);
  const setThinkingLevel = useChatStore((state) => state.setThinkingLevel);

  const selectedLabel = `Thinking / ${THINKING_OPTIONS.find((option) => option.value === thinkingLevel)?.label ?? "Off"}`;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 min-w-0 flex-1 gap-1 px-2 text-xs sm:w-40 sm:flex-none"
        >
          <BrainIcon className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">{selectedLabel}</span>
          <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={thinkingLevel}
          onValueChange={(value) => {
            setThinkingLevel(value);
          }}
        >
          {THINKING_OPTIONS.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Displays a compact active-instruction count popover with per-item disable actions. */
function ActiveInstructionsIndicator({
  instructions,
  onDisable,
}: {
  instructions: UserInstruction[];
  onDisable: (id: string) => void;
}) {
  if (instructions.length === 0) {
    return null;
  }

  const label = instructions.length === 1 ? "instruction" : "instructions";

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
          aria-label={`${instructions.length} active ${label}`}
        >
          {instructions.length} {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-64 p-2">
        <div className="max-h-60 space-y-1 overflow-y-auto">
          <p className="px-2 py-1 text-xs font-medium text-muted-foreground">Active instructions</p>
          {instructions.map((instruction) => (
            <div
              key={instruction.id}
              className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs hover:bg-accent"
            >
              <span className="truncate">{instruction.name}</span>
              <button
                type="button"
                className="shrink-0 rounded-full p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                aria-label={`Disable instruction ${instruction.name}`}
                onClick={() => onDisable(instruction.id)}
              >
                <XIcon className="size-3" />
              </button>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function SlashCommandAutocomplete({
  open,
  onOpenChange,
  onSelect,
  anchorRef,
  items,
  highlightedIndex,
  onHighlightChange,
  fixedWidth,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (name: string) => void;
  anchorRef: React.RefObject<HTMLElement | null>;
  items: SlashItem[];
  highlightedIndex: number;
  onHighlightChange: (index: number) => void;
  fixedWidth: boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  // Scroll highlighted item into view. highlightedIndex itself isn't read
  // here - it's only the trigger for re-running after the DOM's
  // data-highlighted attribute (set by rendering below) has moved.
  // biome-ignore lint/correctness/useExhaustiveDependencies: highlightedIndex is a deliberate re-run trigger, not read in the body
  useEffect(() => {
    if (!listRef.current) return;
    const highlighted = listRef.current.querySelector('[data-highlighted="true"]');
    if (highlighted) {
      highlighted.scrollIntoView({ block: "nearest" });
    }
  }, [highlightedIndex]);

  if (items.length === 0) return null;

  const hasSkills = items.some((i) => i.kind === "skill");
  const hasAgents = items.some((i) => i.kind === "agent");

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <div
          ref={anchorRef as React.RefObject<HTMLDivElement>}
          className={cn(fixedWidth && "max-w-[896px] mx-auto")}
        />
      </PopoverAnchor>
      <PopoverContent
        className="w-80 p-1"
        align="start"
        side="top"
        sideOffset={8}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <div ref={listRef} className="max-h-60 overflow-auto">
          {hasSkills && (
            <>
              <div className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-muted-foreground">
                <SparklesIcon className="size-3" />
                Skills
              </div>
              {items
                .filter((i) => i.kind === "skill")
                .map((item) => {
                  const globalIndex = items.indexOf(item);
                  const isHighlighted = globalIndex === highlightedIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-highlighted={isHighlighted}
                      className={`flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm whitespace-nowrap ${
                        isHighlighted ? "bg-accent" : "hover:bg-accent"
                      }`}
                      onClick={() => onSelect(item.name)}
                      onMouseEnter={() => onHighlightChange(globalIndex)}
                    >
                      <span className="font-medium shrink-0">/{item.name}</span>
                      {item.description && (
                        <span className="truncate text-xs text-muted-foreground">
                          {item.description}
                        </span>
                      )}
                    </button>
                  );
                })}
            </>
          )}
          {hasAgents && (
            <>
              {hasSkills && <div className="my-1 border-t" />}
              <div className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-muted-foreground">
                <BotIcon className="size-3" />
                Agents
              </div>
              {items
                .filter((i) => i.kind === "agent")
                .map((item) => {
                  const globalIndex = items.indexOf(item);
                  const isHighlighted = globalIndex === highlightedIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-highlighted={isHighlighted}
                      className={`flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm whitespace-nowrap ${
                        isHighlighted ? "bg-accent" : "hover:bg-accent"
                      }`}
                      onClick={() => onSelect(item.name)}
                      onMouseEnter={() => onHighlightChange(globalIndex)}
                    >
                      <span className="font-medium shrink-0">/{item.name}</span>
                      {item.description && (
                        <span className="truncate text-xs text-muted-foreground">
                          {item.description}
                        </span>
                      )}
                    </button>
                  );
                })}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Props of {@link ContextUsageIndicator}.
 */
interface ContextUsageIndicatorProps {
  messages: Message[];
  summary: string | null | undefined;
  summarizedUpToId: string | null | undefined;
  systemPrompt: string;
  pendingText: string;
  pendingAttachments: Attachment[];
  providerBaseUrl: string;
  modelId: string;
  models: ModelInfo[];
  /** Selected conversation, whose last reported turn seeds the baseline. */
  conversationId: string | null;
  className?: string;
}

/**
 * Renders the composer's context usage: tokens of the current context against
 * the model's context window, as a count plus a small progress ring.
 *
 * The count is a hybrid. When this conversation has a usable provider-reported
 * usage record from its last completed turn, that record's total tokens (input
 * + output plus every tool-call step) are the baseline, because a provider
 * prompt already contains the system prompt, the tool schemas, and the
 * conversation history up to that turn - framing a local characters/4 estimate
 * cannot see. Added on top are an estimate of the messages recorded after that
 * turn and the unsent draft, which together describe what the next request
 * sends. This matches the context indicators of CLI agents such as Pi, which
 * report provider total tokens of the last turn. The fallback is used when no
 * usable record exists (fresh reload, no completed turn yet, a zero total, or a
 * record whose assistant message is gone): a local estimate of exactly what the
 * next request would send - system prompt + summary (if any) + tail messages +
 * draft.
 *
 * @param props - Context inputs, selected model, and conversation id.
 */
function ContextUsageIndicator({
  messages,
  summary,
  summarizedUpToId,
  systemPrompt,
  pendingText,
  pendingAttachments,
  providerBaseUrl,
  modelId,
  models,
  conversationId,
  className,
}: ContextUsageIndicatorProps) {
  const lastTurnUsage = useChatStore((state) =>
    conversationId ? state.lastTurnUsage[conversationId] : undefined,
  );

  // Provider-reported total tokens of the last completed turn supersede the
  // local estimate only while they describe a message that still exists; a
  // record left over from a deleted or regenerated message would describe a
  // context the next request no longer sends. Trailing messages recorded after
  // that turn are not part of the reported total, so they are estimated on top,
  // exactly like the unsent draft.
  const tokens = useMemo(() => {
    const recordedIndex = lastTurnUsage
      ? messages.findIndex((message) => message.id === lastTurnUsage.messageId)
      : -1;
    const providerTotalTokens =
      lastTurnUsage && lastTurnUsage.totalTokens > 0 && recordedIndex !== -1
        ? lastTurnUsage.totalTokens + estimateTokens(messages.slice(recordedIndex + 1))
        : null;

    if (providerTotalTokens !== null) {
      return providerTotalTokens + estimatePendingTokens(pendingText, pendingAttachments);
    }

    const outgoing = buildOutgoingContext(messages, { summary, summarizedUpToId });
    const combinedSystemPrompt = outgoing.summaryText
      ? [systemPrompt, `Summary of earlier conversation:\n${outgoing.summaryText}`]
          .filter(Boolean)
          .join("\n\n")
      : systemPrompt;

    return (
      estimateTokens(outgoing.messages) +
      estimateTextTokens(combinedSystemPrompt) +
      estimatePendingTokens(pendingText, pendingAttachments)
    );
  }, [
    messages,
    summary,
    summarizedUpToId,
    systemPrompt,
    pendingText,
    pendingAttachments,
    lastTurnUsage,
  ]);
  const contextWindow = useMemo(
    () => resolveContextWindow(providerBaseUrl, modelId, models),
    [providerBaseUrl, modelId, models],
  );
  const ratio = contextWindow > 0 ? tokens / contextWindow : 0;

  const colorClass =
    ratio >= 0.9 ? "text-destructive" : ratio >= 0.7 ? "text-amber-500" : "text-muted-foreground";

  const radius = 6;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - Math.min(1, ratio));

  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <span
        className={cn("text-xs tabular-nums", colorClass)}
        role="status"
        aria-live="off"
        aria-label={`Context usage: ${formatTokenCount(tokens)} of ${formatTokenCount(contextWindow)} tokens`}
      >
        {formatTokenCount(tokens)} / {formatTokenCount(contextWindow)}
      </span>
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        className="-rotate-90 shrink-0"
        aria-hidden="true"
        role="presentation"
      >
        <circle cx="8" cy="8" r={radius} fill="none" strokeWidth="2" className="stroke-muted" />
        <circle
          cx="8"
          cy="8"
          r={radius}
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className={cn("stroke-current transition-[stroke-dashoffset]", colorClass)}
        />
      </svg>
    </div>
  );
}

/** Renders the chat message composer with attachments, selectors, and context indicator. */
export function MessageInput() {
  const [value, setValue] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [slashOpen, setSlashOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const dragCounterRef = useRef(0);
  const {
    sendMessage,
    stop,
    isGenerating,
    canSend,
    isOffline,
    messages,
    systemPrompt,
    isCompacting,
    compactNow,
    enqueueMessage,
    resumeQueue,
    clearQueue,
  } = useChat();
  const conversation = useChatStore(selectSelectedConversation);
  const conversationId = conversation?.id ?? null;
  // Subscribed through the shared empty constant, so the selector snapshot stays
  // stable when this conversation has nothing waiting.
  const queuedMessages = useChatStore((state) => selectConversationQueue(state, conversationId));
  const removeQueuedMessage = useChatStore((state) => state.removeQueuedMessage);
  const { fixedWidth } = useChatWidth();
  const selectedModel = useChatStore((state) => state.selectedModel);
  const disabledModels = useChatStore((state) => state.disabledModels);
  const providers = useChatStore((state) => state.providers);
  const activeSkillId = useAgentsStore((s) => s.activeSkillId);
  const activeAgentId = useAgentsStore((s) => s.activeAgentId);
  const userInstructions = useAgentsStore((s) => s.userInstructions);
  const skills = useAgentsStore((s) => s.skills);
  const agents = useAgentsStore((s) => s.customAgents);
  const setInstructionActive = useAgentsStore((s) => s.setInstructionActive);
  const deactivateSkill = useAgentsStore((s) => s.deactivateSkill);
  const deactivateAgent = useAgentsStore((s) => s.deactivateAgent);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const slashAnchorRef = useRef<HTMLDivElement>(null);

  const activeProvider = useMemo(
    () => providers.find((p) => p.id === selectedModel.providerId),
    [providers, selectedModel.providerId],
  );

  const isModelDisabled = disabledModels.has(
    `${selectedModel.providerId}:${selectedModel.modelId}`,
  );

  const placeholder = useMemo(() => {
    if (isOffline) return "You are offline";
    if (!activeProvider) return "Select a provider and model to start chatting";
    if (isModelDisabled) return "Selected model is disabled. Pick another model in Settings.";
    if (!canSend) return "No enabled models for this provider. Enable one in Settings.";
    // The composer stays editable during a turn; this tells the user what Enter
    // does before they press it.
    if (isGenerating) return "Message... (queued while generating)";
    return "Message...";
  }, [isOffline, activeProvider, isModelDisabled, canSend, isGenerating]);

  const activeInstructions = useMemo(
    () => userInstructions.filter((i) => i.isActive),
    [userInstructions],
  );

  const activeSkillName = useMemo(() => {
    if (!activeSkillId) return null;
    return skills.find((s) => s.id === activeSkillId)?.name ?? null;
  }, [activeSkillId, skills]);

  const activeAgentName = useMemo(() => {
    if (!activeAgentId) return null;
    return agents.find((a) => a.id === activeAgentId)?.name ?? null;
  }, [activeAgentId, agents]);

  const hasActiveItems = Boolean(activeSkillName) || Boolean(activeAgentName);

  // Mirrors the slash-command parsing in useChat's sendMessage: while
  // composing "/name rest", the skill/agent it would activate replaces
  // whatever currently occupies that slot (activateSkill/activateAgent
  // overwrite, they don't stack), and the "/name " prefix itself is
  // stripped from what actually gets sent as content.
  const slashActivation = useMemo(() => {
    const match = value.match(/^\/(\S+)(?:\s+([\s\S]*))?$/);
    if (!match) return null;
    const commandName = match[1] ?? "";
    const rest = match[2] ?? "";

    const skill = skills.find((s) => s.name.toLowerCase() === commandName.toLowerCase());
    if (skill) return { kind: "skill" as const, id: skill.id, rest };

    const agent = agents.find((a) => a.name.toLowerCase() === commandName.toLowerCase());
    if (agent) return { kind: "agent" as const, id: agent.id, rest };

    return null;
  }, [value, skills, agents]);

  const pendingText = slashActivation ? slashActivation.rest : value;
  // sendMessage only falls back to "Hello" when it would otherwise send an
  // empty message that still carries a payload - attachments, or a matched
  // slash command with nothing after it. A plain empty textarea never
  // sends, so it must not pick up the fallback either.
  const trimmedPendingText = pendingText.trim();
  const effectivePendingText =
    trimmedPendingText || (attachments.length > 0 || slashActivation ? "Hello" : "");

  const memoryEnabledForPreview = loadMemoryEnabled();

  const pendingSystemPrompt = useMemo(() => {
    if (!slashActivation) return systemPrompt ?? "";
    return (
      systemPromptFromState({
        activeSkillId: slashActivation.kind === "skill" ? slashActivation.id : activeSkillId,
        activeAgentId: slashActivation.kind === "agent" ? slashActivation.id : activeAgentId,
        memoryEnabled: memoryEnabledForPreview,
        userInstructions,
        skills,
        customAgents: agents,
      }) ?? ""
    );
  }, [
    slashActivation,
    systemPrompt,
    activeSkillId,
    activeAgentId,
    memoryEnabledForPreview,
    userInstructions,
    skills,
    agents,
  ]);

  // Slash command detection
  const slashQuery = useMemo(() => {
    const match = value.match(/^\/(\S*)$/);
    return match ? (match[1] ?? "") : null;
  }, [value]);

  // Show slash autocomplete when user types "/" at the start
  const showSlashAutocomplete = slashQuery !== null && (skills.length > 0 || agents.length > 0);

  // Compute filtered slash items
  const slashItems = useMemo<SlashItem[]>(() => {
    if (slashQuery === null) return [];
    const results: SlashItem[] = [];
    const lowerQuery = slashQuery.toLowerCase();

    for (const skill of skills) {
      if (!slashQuery || skill.name.toLowerCase().includes(lowerQuery)) {
        results.push({
          kind: "skill",
          id: skill.id,
          name: skill.name,
          description: skill.description,
        });
      }
    }
    for (const agent of agents) {
      if (!slashQuery || agent.name.toLowerCase().includes(lowerQuery)) {
        results.push({
          kind: "agent",
          id: agent.id,
          name: agent.name,
          description: agent.description,
        });
      }
    }
    return results;
  }, [skills, agents, slashQuery]);

  const [highlightedIndex, setHighlightedIndex] = useState(0);

  // Reset highlight when slash opens or items change
  // biome-ignore lint/correctness/useExhaustiveDependencies: slashOpen is a deliberate re-run trigger, not read in the body
  useEffect(() => {
    setHighlightedIndex(0);
  }, [slashOpen]);

  function handleSlashSelect(name: string) {
    setValue(`/${name} `);
    setSlashOpen(false);
    setHighlightedIndex(0);
    textareaRef.current?.focus();
  }

  const { submitComposer, handleKeyDown } = useComposerSubmit({
    value,
    attachments,
    isGenerating,
    isCompacting,
    canSend,
    slashOpen,
    slashItems,
    highlightedIndex,
    setValue,
    setAttachments,
    setSlashOpen,
    setHighlightedIndex,
    onSelectSlashItem: handleSlashSelect,
    sendMessage,
    enqueueMessage,
  });

  function handleValueChange(newValue: string) {
    setValue(newValue);
    // Show slash autocomplete when user types / at start
    if (newValue.startsWith("/") && !newValue.includes(" ")) {
      setSlashOpen(true);
    } else {
      setSlashOpen(false);
    }
  }

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleWindowKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (event.defaultPrevented) return;

      // One Escape performs one action: a key press inside a dialog, popover,
      // combobox popup, or sheet dismisses that surface and must not also stop the
      // turn. Every Radix dialog and popover surface, the Base UI combobox popup
      // used by the model selector, and a sheet set `role="dialog"`, so all of them
      // match the guard below. A dropdown menu sets `role="menu"` and a select sets
      // `role="listbox"`, so Escape with one of those open still stops the turn.
      //
      // The approval dialog relies on this: Radix dismisses it on a `document`
      // capture listener, which resolves the request as denied and empties the
      // queue synchronously, so by the time this `window` bubble listener runs the
      // queue length says nothing about what just happened. The event target is the
      // ordering-independent signal.
      //
      // After a deny, a further Escape once the dialog has closed stops the turn
      // like any other Escape: the content stays mounted through its exit
      // animation, so only a press in that window is swallowed by the guard.
      if (event.target instanceof Element && event.target.closest('[role="dialog"]') !== null) {
        return;
      }

      if (slashOpen) {
        event.preventDefault();
        setSlashOpen(false);
        return;
      }

      const target = event.target as HTMLElement;
      const isInTextarea = target === textareaRef.current;
      const isInInput = target.tagName === "INPUT" || target.tagName === "TEXTAREA";

      if (isGenerating) {
        // Escape stops the running turn only; it is never a request to discard
        // the queued messages waiting behind that turn.
        event.preventDefault();
        stop();
      } else if (isInTextarea && value.length > 0) {
        event.preventDefault();
        setValue("");
      } else if (!isInInput) {
        return;
      }
    }

    window.addEventListener("keydown", handleWindowKeyDown);
    return () => window.removeEventListener("keydown", handleWindowKeyDown);
  }, [isGenerating, stop, value, slashOpen]);

  function handleStop() {
    stop();
  }

  function handleAttachClick() {
    fileInputRef.current?.click();
  }

  /** Validates and converts selected or dropped files into chat attachments. */
  async function processFiles(files: FileList | File[]): Promise<void> {
    if (files.length === 0) {
      return;
    }

    const newAttachments: Attachment[] = [];

    for (const file of Array.from(files)) {
      if (!isSupportedFile(file)) {
        toast.error(`Unsupported file type: ${file.name}`, {
          description: "Supported: images, PDF, and common text/code files.",
        });
        continue;
      }

      if (file.size > MAX_FILE_SIZE) {
        toast.error(`File too large: ${file.name}`, {
          description: `Maximum file size is ${formatFileSize(MAX_FILE_SIZE)}.`,
        });
        continue;
      }

      try {
        const attachment = await readFileAsAttachment(file);
        newAttachments.push(attachment);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to read file";
        toast.error(message);
      }
    }

    if (newAttachments.length > 0) {
      setAttachments((prev) => [...prev, ...newAttachments]);
    }
  }

  /** Handles files chosen via the hidden file picker input. */
  async function handleFilesSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const files = event.target.files;

    if (!files || files.length === 0) {
      return;
    }

    await processFiles(files);

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  /** Checks whether a drag event carries files. */
  function hasDraggedFiles(event: React.DragEvent<HTMLElement>): boolean {
    return Array.from(event.dataTransfer.types).includes("Files");
  }

  /** Activates the composer dropzone highlight when dragging files into the area. */
  function handleDragEnter(event: React.DragEvent<HTMLElement>): void {
    if (!hasDraggedFiles(event)) {
      return;
    }

    event.preventDefault();
    dragCounterRef.current += 1;
    setIsDragging(true);
  }

  /** Keeps the dropzone active while files are dragged over the composer. */
  function handleDragOver(event: React.DragEvent<HTMLElement>): void {
    if (!hasDraggedFiles(event)) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  /** Clears the dropzone highlight once the dragged files leave the composer. */
  function handleDragLeave(event: React.DragEvent<HTMLElement>): void {
    if (!hasDraggedFiles(event)) {
      return;
    }

    event.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);

    if (dragCounterRef.current === 0) {
      setIsDragging(false);
    }
  }

  /** Processes files dropped onto the composer through the shared attachment path. */
  function handleDrop(event: React.DragEvent<HTMLElement>): void {
    if (!hasDraggedFiles(event)) {
      return;
    }

    event.preventDefault();
    dragCounterRef.current = 0;
    setIsDragging(false);

    if (event.dataTransfer.files.length > 0) {
      void processFiles(event.dataTransfer.files);
    }
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }

  async function handlePaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = event.clipboardData?.items;
    if (!items) return;

    for (const item of items) {
      if (item.type.startsWith("image/")) {
        event.preventDefault();
        const blob = item.getAsFile();
        if (!blob) continue;

        if (blob.size > MAX_FILE_SIZE) {
          toast.error("Pasted image too large", {
            description: `Maximum file size is ${formatFileSize(MAX_FILE_SIZE)}.`,
          });
          continue;
        }

        try {
          const name = `pasted-image.${item.type.split("/")[1] || "png"}`;
          const attachment = await blobToAttachment(blob, name);
          setAttachments((prev) => [...prev, attachment]);
        } catch (error) {
          const message = error instanceof Error ? error.message : "Failed to paste image";
          toast.error(message);
        }
      }
    }
  }

  const hasAttachments = attachments.length > 0;

  // The Queue button mirrors the Submit gate: it is only rendered when the same
  // submission would be accepted, so it can never be visible and inert
  // mid-turn.
  const canQueue =
    isGenerating && canSend && !isCompacting && (value.trim().length > 0 || hasAttachments);

  return (
    <div className="border-t bg-background px-3 py-2">
      <div className={cn(fixedWidth && "max-w-[896px] mx-auto")}>
        <QueuedMessages
          messages={queuedMessages}
          isPaused={queuedMessages.length > 0 && !isGenerating}
          onRemove={(messageId) => {
            if (conversationId) {
              removeQueuedMessage(conversationId, messageId);
            }
          }}
          onResume={resumeQueue}
          onClear={clearQueue}
        />
      </div>
      <section
        aria-label="Message composer"
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "relative flex flex-col rounded-2xl border bg-background p-1.5 transition-colors dark:bg-transparent",
          fixedWidth && "max-w-[896px] mx-auto",
          isDragging && "border-primary bg-primary/5 ring-2 ring-primary/30 dark:bg-primary/10",
        )}
      >
        {isDragging && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-2xl bg-background/80 backdrop-blur-[1px]">
            <div className="flex items-center gap-2 rounded-full border border-primary/40 bg-background px-4 py-1.5 text-sm font-medium text-primary shadow-sm">
              <PaperclipIcon className="size-4" />
              Drop files to attach
            </div>
          </div>
        )}
        {hasActiveItems && (
          <div className="flex flex-wrap gap-1.5 px-2 pb-1.5">
            {activeSkillName && (
              <div className="inline-flex items-center gap-1 rounded-full border bg-accent/50 px-2.5 py-0.5 text-xs">
                <SparklesIcon className="size-3 text-muted-foreground" />
                <span className="text-muted-foreground">Skill:</span>
                <span className="font-medium">{activeSkillName}</span>
                <button
                  type="button"
                  className="ml-0.5 rounded-full hover:bg-accent"
                  aria-label={`Deactivate skill ${activeSkillName}`}
                  onClick={() => deactivateSkill()}
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            )}
            {activeAgentName && (
              <div className="inline-flex items-center gap-1 rounded-full border bg-accent/50 px-2.5 py-0.5 text-xs">
                <BotIcon className="size-3 text-muted-foreground" />
                <span className="text-muted-foreground">Agent:</span>
                <span className="font-medium">{activeAgentName}</span>
                <button
                  type="button"
                  className="ml-0.5 rounded-full hover:bg-accent"
                  aria-label={`Deactivate agent ${activeAgentName}`}
                  onClick={() => deactivateAgent()}
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            )}
          </div>
        )}
        {hasAttachments && (
          <div className="flex flex-wrap gap-2 px-2 pb-1.5">
            {attachments.map((attachment) => (
              <div
                key={attachment.id}
                className="group/attachment relative flex items-center gap-3 rounded-lg border bg-muted/50 py-2 pl-3 pr-8 text-xs"
              >
                {IMAGE_MIME_TYPES.includes(attachment.type) && attachment.data ? (
                  <img
                    src={attachment.data}
                    alt={attachment.name}
                    className="size-10 rounded object-cover"
                  />
                ) : (
                  <div className="flex size-10 items-center justify-center rounded bg-muted">
                    {attachment.type.startsWith("image/") ? (
                      <ImageIcon className="size-5 text-muted-foreground" />
                    ) : (
                      <FileTextIcon className="size-5 text-muted-foreground" />
                    )}
                  </div>
                )}
                <div className="flex flex-col min-w-0">
                  <span className="max-w-36 truncate font-medium">{attachment.name}</span>
                  <span className="text-muted-foreground">{formatFileSize(attachment.size)}</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="absolute right-1 top-1 size-5 rounded-full opacity-0 group-hover/attachment:opacity-100 group-focus-within/attachment:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                  aria-label={`Remove ${attachment.name}`}
                  onClick={() => removeAttachment(attachment.id)}
                >
                  <XIcon className="size-3" />
                </Button>
              </div>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <Textarea
            placeholder={placeholder}
            value={value}
            onChange={(event) => handleValueChange(event.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            rows={1}
            ref={textareaRef}
            className="max-h-60 min-h-9 resize-none border-0 bg-transparent px-3 py-2 shadow-none focus-visible:ring-0 dark:bg-transparent"
            maxLength={MAX_MESSAGE_LENGTH}
            aria-label="Message input"
          />
          <div className="flex items-center gap-1 p-0.5">
            {/* Same gate as Submit: a Queue button that cannot submit is never rendered. */}
            {canQueue && (
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="Queue message"
                onClick={submitComposer}
              >
                <ArrowUpIcon className="size-4" />
              </Button>
            )}
            {isGenerating ? (
              <Button
                type="button"
                size="icon-sm"
                variant="destructive"
                aria-label="Stop generating"
                onClick={handleStop}
              >
                <SquareIcon className="size-4 fill-current" />
              </Button>
            ) : (
              <Button
                type="button"
                size="icon-sm"
                aria-label="Send message"
                disabled={(!value.trim() && !hasAttachments) || !canSend || isCompacting}
                onClick={submitComposer}
              >
                <ArrowUpIcon className="size-4" />
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1 px-0.5 pt-1">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={handleFilesSelected}
            accept={ACCEPTED_FILE_TYPES}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Attach file"
            onClick={handleAttachClick}
          >
            <PaperclipIcon className="size-3.5" />
          </Button>
          <ModelSelector />
          <ThinkingSelector />
          <ActiveInstructionsIndicator
            instructions={activeInstructions}
            onDisable={(id) => setInstructionActive(id, false)}
          />
          {activeProvider && (
            <div className="group/context-actions ml-auto flex items-center gap-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className={cn(
                      "text-muted-foreground opacity-60 transition-opacity hover:opacity-100 hover:text-foreground group-hover/context-actions:opacity-100 group-focus-within/context-actions:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100",
                      isCompacting && "opacity-100",
                    )}
                    aria-label="Compact context now"
                    disabled={isCompacting || isGenerating || messages.length < 2}
                    onClick={() => void compactNow()}
                  >
                    {isCompacting ? (
                      <Loader2Icon className="size-3.5 animate-spin" />
                    ) : (
                      <ShrinkIcon className="size-3.5" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Compact context now</TooltipContent>
              </Tooltip>
              <ContextUsageIndicator
                messages={messages}
                summary={conversation?.summary}
                summarizedUpToId={conversation?.summarizedUpToId}
                systemPrompt={pendingSystemPrompt}
                pendingText={effectivePendingText}
                pendingAttachments={attachments}
                providerBaseUrl={activeProvider.baseUrl}
                models={activeProvider.models}
                modelId={selectedModel.modelId}
                conversationId={conversation?.id ?? null}
              />
            </div>
          )}
        </div>
      </section>
      <SlashCommandAutocomplete
        open={slashOpen && showSlashAutocomplete && slashItems.length > 0}
        onOpenChange={setSlashOpen}
        onSelect={handleSlashSelect}
        anchorRef={slashAnchorRef}
        items={slashItems}
        highlightedIndex={highlightedIndex}
        onHighlightChange={setHighlightedIndex}
        fixedWidth={fixedWidth}
      />
    </div>
  );
}
