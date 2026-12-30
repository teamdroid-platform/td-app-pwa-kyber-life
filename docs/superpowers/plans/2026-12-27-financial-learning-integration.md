# Financial Continuous Learning Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect KyberLife PWA (`td-app-pwa-kyber-life`) to the n8n `financial-learning` workflow (`ingest`, `undo`, `rehabilitate`) across Scanner Inbox confirmations, AI Text/Voice Capture saves, and a new personal rules management tab in Financial Settings.

**Architecture:** Introduce a dedicated learning layer (`FinancialLearningRule` entity, `IFinancialLearningRuleRepository` with `createServiceRoleClient()` strictly scoped to `PERSONAL` + `owner_user_id`, `FinancialLearningWebhookClient`, and `FinancialLearningService`) so existing business services remain decoupled from HTTP transport. Trigger `POST /webhook/learning/ingest` non-blockingly via Next.js `after()` inside `mapInboxTransactionAction` and `createTransactionAction`, and expose `get`/`undo`/`rehabilitate` Server Actions consumed by a new mobile-first `Aprendizajes` tab in Financial Settings.

**Tech Stack:** Next.js 16 (App Router, Server Actions, `after()`), React 19, TypeScript (strict, no `any`), Zod 4, Supabase JS (`createServiceRoleClient`), Tailwind CSS v4, Radix UI (`Dialog`, `AlertDialog`, `Tabs`), Sonner, Jest 30 + React Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-27-financial-learning-integration-design.md`

## Global Constraints

- Strict TypeScript everywhere: no `any` in new code.
- Local commits only using Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`); never run `git push`, open PRs, or merge automatically.
- `confirmed.type` and `confirmed.source.cardType` sent to `/webhook/learning/ingest` MUST be lowercase (`"expense"`, `"transfer"`, `"credit"`, `"debit"`) to match `learning-core.js`.
- `POST /webhook/learning/ingest` MUST be strictly fire-and-forget and fail-open: missing env var, timeout, HTTP error, or network failure must NEVER fail or delay transaction confirmation/creation.
- `financial_learning_rules` has RLS enabled without `SELECT` policies: server-side queries MUST use `createServiceRoleClient()` strictly filtered by `scope = 'PERSONAL'` and `owner_user_id = userId`, where `userId` always comes from `requireUserId()`.
- Before calling `/webhook/learning/undo` (`mode: "rule"`) or `/webhook/learning/rehabilitate`, server code MUST verify via `findPersonalById(ruleId, userId)` that the rule belongs to the authenticated user as `PERSONAL`.
- Unit `.test.ts` files live under `__tests__/services/` or `__tests__/validators/` (run via `npx jest --config jest.unit.config.js`), and React `.test.tsx` files live under `__tests__/components/` (run via `npx jest`).
- Mobile-first UI matching KyberLife dark/light tokens in `src/app/globals.css`.

---

### Task 1: Environment Variables, Domain Entities, and Learning Rule Repositories

**Files:**
- Modify: `.env.example:65-82`
- Modify: `src/domain/entities/financial.ts:86-109`
- Modify: `src/infrastructure/repositories/supabase/supabase-financial-scanner-transaction-repository.ts:1-125`
- Create: `src/domain/entities/financial-learning.ts`
- Create: `src/domain/repositories/financial-learning.ts`
- Create: `src/infrastructure/repositories/financial-learning-in-memory.ts`
- Create: `src/infrastructure/repositories/supabase/supabase-financial-learning-rule-repository.ts`
- Modify: `src/infrastructure/repositories/supabase/index.ts:1-30`
- Test: `__tests__/services/financial-learning-repository.test.ts`

**Interfaces:**
- Consumes: `BaseEntity`, `UUID`, `ISODate` from `src/domain/core.ts`; `createServiceRoleClient` from `src/infrastructure/supabase/service-role.ts`.
- Produces:
  - `FinancialScannerTransaction.rawExtraction?: Record<string, unknown> | null`
  - `FinancialScannerTransaction.appliedRuleIds?: string[]`
  - `FinancialLearningRule`, `LearningRuleScope`, `LearningRuleType`, `LearningRuleStatus`, `MerchantAliasResolutionPayload`, `AccountMappingResolutionPayload`, `LearningResolutionPayload` in `src/domain/entities/financial-learning.ts`
  - `IFinancialLearningRuleRepository` (`findPersonalByOwnerId(userId)`, `findPersonalById(ruleId, userId)`) in `src/domain/repositories/financial-learning.ts`
  - `InMemoryFinancialLearningRuleRepository` and `SupabaseFinancialLearningRuleRepository`

- [ ] **Step 1: Write the failing test**

Create `__tests__/services/financial-learning-repository.test.ts`:

```ts
import { InMemoryFinancialLearningRuleRepository } from "@/infrastructure/repositories/financial-learning-in-memory";
import { SupabaseFinancialLearningRuleRepository } from "@/infrastructure/repositories/supabase/supabase-financial-learning-rule-repository";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";

jest.mock("@/infrastructure/supabase/service-role", () => ({
    createServiceRoleClient: jest.fn(),
}));

import { createServiceRoleClient } from "@/infrastructure/supabase/service-role";

const USER_A = "11111111-1111-4111-a111-111111111111";
const USER_B = "22222222-2222-4222-a222-222222222222";

function makeRule(overrides: Partial<FinancialLearningRule> = {}): FinancialLearningRule {
    return {
        id: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
        scope: "PERSONAL",
        ownerUserId: USER_A,
        ruleType: "MERCHANT_ALIAS",
        patternKey: "primax ecuador",
        matchCriteria: { raw_sample: "PRIMAX ECUADOR" },
        resolutionPayload: {
            canonical_merchant_name: "Primax",
            default_category_name: "Combustible",
            forced_tx_type: "expense",
            default_title: "Compra de combustible",
        },
        status: "ACTIVE",
        confidenceScore: 1,
        confirmationCount: 2,
        hitCount: 4,
        contradictionCount: 0,
        promotedFromConsensus: false,
        version: 2,
        createdAt: "2026-12-26T10:00:00.000Z",
        updatedAt: "2026-12-27T10:00:00.000Z",
        ...overrides,
    };
}

describe("FinancialLearningRuleRepository", () => {
    beforeEach(() => jest.clearAllMocks());

    it("InMemory filtra estrictamente por PERSONAL y ownerUserId, ordenado por updatedAt DESC", async () => {
        const repo = new InMemoryFinancialLearningRuleRepository([
            makeRule({ id: "r-old", ownerUserId: USER_A, updatedAt: "2026-12-25T10:00:00.000Z" }),
            makeRule({ id: "r-new", ownerUserId: USER_A, updatedAt: "2026-12-27T12:00:00.000Z" }),
            makeRule({ id: "r-other", ownerUserId: USER_B }),
            makeRule({ id: "r-global", scope: "GLOBAL", ownerUserId: null }),
        ]);

        const list = await repo.findPersonalByOwnerId(USER_A);
        expect(list.map((r) => r.id)).toEqual(["r-new", "r-old"]);

        expect(await repo.findPersonalById("r-new", USER_A)).not.toBeNull();
        expect(await repo.findPersonalById("r-other", USER_A)).toBeNull();
        expect(await repo.findPersonalById("r-global", USER_A)).toBeNull();
    });

    it("Supabase usa service-role, filtra scope=PERSONAL y owner_user_id, y mapea snake_case a camelCase", async () => {
        const orderMock = jest.fn().mockResolvedValue({
            data: [
                {
                    id: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
                    scope: "PERSONAL",
                    owner_user_id: USER_A,
                    rule_type: "MERCHANT_ALIAS",
                    pattern_key: "primax ecuador",
                    match_criteria: { raw_sample: "PRIMAX ECUADOR" },
                    resolution_payload: { canonical_merchant_name: "Primax" },
                    status: "ACTIVE",
                    confidence_score: "0.75",
                    confirmation_count: 2,
                    hit_count: 5,
                    contradiction_count: 1,
                    promoted_from_consensus: false,
                    version: 3,
                    created_at: "2026-12-26T10:00:00.000Z",
                    updated_at: "2026-12-27T10:00:00.000Z",
                },
            ],
            error: null,
        });
        const eqOwnerMock = jest.fn().mockReturnValue({ order: orderMock });
        const eqScopeMock = jest.fn().mockReturnValue({ eq: eqOwnerMock });
        const selectMock = jest.fn().mockReturnValue({ eq: eqScopeMock });
        const fromMock = jest.fn().mockReturnValue({ select: selectMock });
        (createServiceRoleClient as jest.Mock).mockReturnValue({ from: fromMock });

        const repo = new SupabaseFinancialLearningRuleRepository();
        const result = await repo.findPersonalByOwnerId(USER_A);

        expect(fromMock).toHaveBeenCalledWith("financial_learning_rules");
        expect(eqScopeMock).toHaveBeenCalledWith("scope", "PERSONAL");
        expect(eqOwnerMock).toHaveBeenCalledWith("owner_user_id", USER_A);
        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({
            id: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
            ownerUserId: USER_A,
            ruleType: "MERCHANT_ALIAS",
            patternKey: "primax ecuador",
            confidenceScore: 0.75,
            hitCount: 5,
            version: 3,
        });
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest --config jest.unit.config.js __tests__/services/financial-learning-repository.test.ts`
Expected: FAIL — modules `financial-learning-in-memory` and `supabase-financial-learning-rule-repository` do not exist.

- [ ] **Step 3: Implement `.env.example`, entities, scanner repository mapping, and learning repositories**

1. Append to `.env.example`:

```env

# N8N webhooks for financial continuous learning & undo (optional)
# Ingest fails open when unset; undo/rehabilitate require these URLs to operate.
N8N_LEARNING_INGEST_WEBHOOK_URL=https://your-n8n-instance.com/webhook/learning/ingest
N8N_LEARNING_UNDO_WEBHOOK_URL=https://your-n8n-instance.com/webhook/learning/undo
N8N_LEARNING_REHABILITATE_WEBHOOK_URL=https://your-n8n-instance.com/webhook/learning/rehabilitate
```

2. Update `FinancialScannerTransaction` in `src/domain/entities/financial.ts` adding:

```ts
    /** Snapshot original del LLM antes de aplicar reglas de aprendizaje. */
    rawExtraction?: Record<string, unknown> | null;
    /** IDs de reglas de `financial_learning_rules` aplicadas al detectar este movimiento. */
    appliedRuleIds?: string[];
```

3. Update `src/infrastructure/repositories/supabase/supabase-financial-scanner-transaction-repository.ts`:
   - In `mapToEntity(row)`: add `rawExtraction: row.raw_extraction ?? null,` and `appliedRuleIds: Array.isArray(row.applied_rule_ids) ? row.applied_rule_ids : [],`
   - In `mapToRow(entity)`: add `raw_extraction: entity.rawExtraction ?? null,` and `applied_rule_ids: entity.appliedRuleIds ?? [],`
   - In `update(entity)`: add `if (entity.rawExtraction !== undefined) rowData.raw_extraction = entity.rawExtraction;` and `if (entity.appliedRuleIds !== undefined) rowData.applied_rule_ids = entity.appliedRuleIds;`

4. Create `src/domain/entities/financial-learning.ts`:

```ts
import type { ISODate, UUID } from "../core";

export type LearningRuleScope = "PERSONAL" | "GLOBAL";
export type LearningRuleType = "MERCHANT_ALIAS" | "ACCOUNT_MAPPING";
export type LearningRuleStatus = "ACTIVE" | "SUPPRESSED" | "DISABLED" | "PENDING_CONFIRMATION";

export interface MerchantAliasResolutionPayload {
    canonical_merchant_name?: string | null;
    default_category_name?: string | null;
    forced_tx_type?: string | null;
    default_title?: string | null;
}

export interface AccountMappingResolutionPayload {
    target_kind?: "card" | "account" | null;
    card_id?: string | null;
    account_id?: string | null;
    bank_institution_id?: string | null;
    bank_name?: string | null;
    card_type?: string | null;
    last_four?: string | null;
    canonical_account_display?: string | null;
}

export type LearningResolutionPayload =
    | MerchantAliasResolutionPayload
    | AccountMappingResolutionPayload;

export interface FinancialLearningRule {
    id: UUID;
    scope: LearningRuleScope;
    ownerUserId: UUID | null;
    ruleType: LearningRuleType;
    patternKey: string;
    matchCriteria: Record<string, unknown>;
    resolutionPayload: LearningResolutionPayload;
    status: LearningRuleStatus;
    confidenceScore: number;
    confirmationCount: number;
    hitCount: number;
    contradictionCount: number;
    promotedFromConsensus: boolean;
    version: number;
    createdAt: ISODate;
    updatedAt: ISODate;
}
```

5. Create `src/domain/repositories/financial-learning.ts`:

```ts
import type { UUID } from "../core";
import type { FinancialLearningRule } from "../entities/financial-learning";

export interface IFinancialLearningRuleRepository {
    findPersonalByOwnerId(userId: UUID): Promise<FinancialLearningRule[]>;
    findPersonalById(ruleId: UUID, userId: UUID): Promise<FinancialLearningRule | null>;
}
```

6. Create `src/infrastructure/repositories/financial-learning-in-memory.ts`:

```ts
import type { UUID } from "@/domain/core";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";
import type { IFinancialLearningRuleRepository } from "@/domain/repositories/financial-learning";

export class InMemoryFinancialLearningRuleRepository implements IFinancialLearningRuleRepository {
    private rules: FinancialLearningRule[];

    constructor(initialRules: FinancialLearningRule[] = []) {
        this.rules = initialRules.map((r) => ({ ...r }));
    }

    async findPersonalByOwnerId(userId: UUID): Promise<FinancialLearningRule[]> {
        return this.rules
            .filter((r) => r.scope === "PERSONAL" && r.ownerUserId === userId)
            .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
            .map((r) => ({ ...r }));
    }

    async findPersonalById(ruleId: UUID, userId: UUID): Promise<FinancialLearningRule | null> {
        const found = this.rules.find(
            (r) => r.id === ruleId && r.scope === "PERSONAL" && r.ownerUserId === userId,
        );
        return found ? { ...found } : null;
    }

    /** Test helper to mutate state in memory. */
    upsertForTest(rule: FinancialLearningRule): void {
        const idx = this.rules.findIndex((r) => r.id === rule.id);
        if (idx >= 0) {
            this.rules[idx] = { ...rule };
        } else {
            this.rules.push({ ...rule });
        }
    }
}
```

7. Create `src/infrastructure/repositories/supabase/supabase-financial-learning-rule-repository.ts`:

```ts
import type { UUID } from "@/domain/core";
import type {
    FinancialLearningRule,
    LearningResolutionPayload,
    LearningRuleScope,
    LearningRuleStatus,
    LearningRuleType,
} from "@/domain/entities/financial-learning";
import type { IFinancialLearningRuleRepository } from "@/domain/repositories/financial-learning";
import { createServiceRoleClient } from "@/infrastructure/supabase/service-role";

interface FinancialLearningRuleRow {
    id: string;
    scope: string;
    owner_user_id: string | null;
    rule_type: string;
    pattern_key: string;
    match_criteria: Record<string, unknown> | null;
    resolution_payload: LearningResolutionPayload | null;
    status: string;
    confidence_score: number | string | null;
    confirmation_count: number | null;
    hit_count: number | null;
    contradiction_count: number | null;
    promoted_from_consensus: boolean | null;
    version: number | null;
    created_at: string;
    updated_at: string;
}

export class SupabaseFinancialLearningRuleRepository implements IFinancialLearningRuleRepository {
    private readonly tableName = "financial_learning_rules";

    private mapToEntity(row: FinancialLearningRuleRow): FinancialLearningRule {
        return {
            id: row.id,
            scope: row.scope as LearningRuleScope,
            ownerUserId: row.owner_user_id ?? null,
            ruleType: row.rule_type as LearningRuleType,
            patternKey: row.pattern_key,
            matchCriteria: row.match_criteria && typeof row.match_criteria === "object" ? row.match_criteria : {},
            resolutionPayload: (row.resolution_payload && typeof row.resolution_payload === "object"
                ? row.resolution_payload
                : {}) as LearningResolutionPayload,
            status: row.status as LearningRuleStatus,
            confidenceScore: row.confidence_score !== null && row.confidence_score !== undefined
                ? Number(row.confidence_score)
                : 1,
            confirmationCount: row.confirmation_count ?? 0,
            hitCount: row.hit_count ?? 0,
            contradictionCount: row.contradiction_count ?? 0,
            promotedFromConsensus: Boolean(row.promoted_from_consensus),
            version: row.version ?? 1,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        };
    }

    async findPersonalByOwnerId(userId: UUID): Promise<FinancialLearningRule[]> {
        const supabase = createServiceRoleClient();
        const { data, error } = await supabase
            .from(this.tableName)
            .select("*")
            .eq("scope", "PERSONAL")
            .eq("owner_user_id", userId)
            .order("updated_at", { ascending: false });

        if (error) {
            throw error;
        }
        return ((data ?? []) as FinancialLearningRuleRow[]).map((row) => this.mapToEntity(row));
    }

    async findPersonalById(ruleId: UUID, userId: UUID): Promise<FinancialLearningRule | null> {
        const supabase = createServiceRoleClient();
        const { data, error } = await supabase
            .from(this.tableName)
            .select("*")
            .eq("id", ruleId)
            .eq("scope", "PERSONAL")
            .eq("owner_user_id", userId)
            .maybeSingle();

        if (error || !data) {
            return null;
        }
        return this.mapToEntity(data as FinancialLearningRuleRow);
    }
}
```

8. Export `supabase-financial-learning-rule-repository` in `src/infrastructure/repositories/supabase/index.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest --config jest.unit.config.js __tests__/services/financial-learning-repository.test.ts`
Expected: PASS (2/2 tests).

- [ ] **Step 5: Commit**

```bash
git add .env.example src/domain/entities/financial.ts src/domain/entities/financial-learning.ts src/domain/repositories/financial-learning.ts src/infrastructure/repositories/financial-learning-in-memory.ts src/infrastructure/repositories/supabase/supabase-financial-learning-rule-repository.ts src/infrastructure/repositories/supabase/supabase-financial-scanner-transaction-repository.ts src/infrastructure/repositories/supabase/index.ts __tests__/services/financial-learning-repository.test.ts
git commit -m "feat(learning): add env vars, domain types, and learning rule repositories"
```

---

### Task 2: Preserve `learning_trace` in `aiExtractionSchema`

**Files:**
- Modify: `src/lib/validators/ai-capture-schemas.ts:40-150`
- Test: `__tests__/validators/ai-capture-schemas.test.ts`

**Interfaces:**
- Produces: `AiExtraction.learning_trace: { raw_extraction: Record<string, unknown> | null; applied_rule_ids: string[] } | null`

- [ ] **Step 1: Write the failing test**

Add tests in `__tests__/validators/ai-capture-schemas.test.ts`:

```ts
import { aiExtractionSchema, isEmptyExtraction } from "@/lib/validators/ai-capture-schemas";

    it("debe preservar learning_trace con raw_extraction y applied_rule_ids", () => {
        const ruleId = "44444444-4444-4444-a444-444444444444";
        const raw = {
            success: true,
            data: {
                type: "expense",
                title: "Compra de combustible",
                amount: 25,
                merchant_name: "Primax",
                category_name: "Combustible",
                learning_trace: {
                    raw_extraction: {
                        merchant_name: "PRIMAX ECUADOR",
                        type: "expense",
                        category_name: "Otros",
                        title: "COMPRA EN COMERCIO",
                    },
                    applied_rule_ids: [ruleId],
                },
            },
        };

        const parsed = aiExtractionSchema.parse(raw);
        expect(parsed.learning_trace).toEqual({
            raw_extraction: {
                merchant_name: "PRIMAX ECUADOR",
                type: "expense",
                category_name: "Otros",
                title: "COMPRA EN COMERCIO",
            },
            applied_rule_ids: [ruleId],
        });
    });

    it("debe tolerar learning_trace malformado sin rechazar la extracción", () => {
        const parsed = aiExtractionSchema.parse({
            type: "expense",
            amount: 12,
            learning_trace: {
                raw_extraction: "not-an-object",
                applied_rule_ids: ["not-a-uuid"],
            },
        });
        expect(parsed.amount).toBe(12);
        expect(parsed.learning_trace).toEqual({
            raw_extraction: null,
            applied_rule_ids: [],
        });
    });

    it("isEmptyExtraction devuelve true si el payload solo contiene learning_trace", () => {
        const parsed = aiExtractionSchema.parse({
            learning_trace: {
                raw_extraction: { merchant_name: "X" },
                applied_rule_ids: [],
            },
        });
        expect(isEmptyExtraction(parsed)).toBe(true);
    });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest --config jest.unit.config.js __tests__/validators/ai-capture-schemas.test.ts`
Expected: FAIL — `parsed.learning_trace` is `undefined`.

- [ ] **Step 3: Implement `looseLearningTrace` in `src/lib/validators/ai-capture-schemas.ts`**

Add `looseLearningTrace` right after `looseDestination` and add `learning_trace: looseLearningTrace` to `extractionFieldsSchema` (keeping `EXTRACTION_KEYS` unchanged):

```ts
const looseLearningTrace = z.object({
    raw_extraction: z.record(z.string(), z.unknown()).nullish().catch(null).default(null),
    applied_rule_ids: z.array(z.string().uuid()).nullish().catch([]).default([]),
}).nullish().catch(null).default(null);
```

And export `type AiLearningTrace = NonNullable<AiExtraction["learning_trace"]>;`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest --config jest.unit.config.js __tests__/validators/ai-capture-schemas.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/validators/ai-capture-schemas.ts __tests__/validators/ai-capture-schemas.test.ts
git commit -m "feat(ai-capture): preserve learning_trace in aiExtractionSchema"
```

---

### Task 3: `FinancialLearningWebhookClient` & Background Dispatcher

**Files:**
- Create: `src/infrastructure/n8n/financial-learning-client.ts`
- Create: `src/lib/background-task.ts`
- Test: `__tests__/services/financial-learning-client.test.ts`

**Interfaces:**
- Produces:
  - `LearningIngestPayload`, `LearningUndoRuleRequest`, `LearningUndoSinceRequest`, `LearningUndoRequest`, `LearningUndoResponse`, `LearningRehabilitateRequest`, `LearningRehabilitateResponse`, `IFinancialLearningWebhookClient`, `FinancialLearningWebhookClient` in `src/infrastructure/n8n/financial-learning-client.ts`
  - `runInBackground(task: () => Promise<void>): void` in `src/lib/background-task.ts`

- [ ] **Step 1: Write the failing test**

Create `__tests__/services/financial-learning-client.test.ts`:

```ts
import {
    FinancialLearningWebhookClient,
    type LearningIngestPayload,
} from "@/infrastructure/n8n/financial-learning-client";

const sampleIngest: LearningIngestPayload = {
    userId: "11111111-1111-4111-a111-111111111111",
    sourceWorkflow: "financial-scanner",
    sourceTransactionRef: "tx-ref-1",
    detected: { merchant: "PRIMAX ECUADOR", raw_extraction: { merchant: "PRIMAX ECUADOR" }, applied_rule_ids: [] },
    confirmed: {
        merchant: "Primax",
        type: "expense",
        category: "Combustible",
        description: "Compra de combustible",
        source: null,
    },
};

describe("FinancialLearningWebhookClient", () => {
    const originalEnv = process.env;
    const originalFetch = global.fetch;

    beforeEach(() => {
        process.env = { ...originalEnv };
        delete process.env.N8N_LEARNING_INGEST_WEBHOOK_URL;
        delete process.env.N8N_LEARNING_UNDO_WEBHOOK_URL;
        delete process.env.N8N_LEARNING_REHABILITATE_WEBHOOK_URL;
        jest.spyOn(console, "warn").mockImplementation(() => {});
        jest.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        process.env = originalEnv;
        global.fetch = originalFetch;
        jest.restoreAllMocks();
    });

    it("ingest omite en silencio si N8N_LEARNING_INGEST_WEBHOOK_URL no está configurada", async () => {
        const fetchMock = jest.fn();
        global.fetch = fetchMock as unknown as typeof fetch;

        const client = new FinancialLearningWebhookClient();
        const res = await client.ingest(sampleIngest);

        expect(res).toEqual({ sent: false, skipped: true });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("ingest hace POST con JSON y degrada sin lanzar error si n8n responde 500", async () => {
        process.env.N8N_LEARNING_INGEST_WEBHOOK_URL = "https://n8n.test/webhook/learning/ingest";
        const fetchMock = jest.fn().mockResolvedValue({
            ok: false,
            status: 500,
            statusText: "Internal Server Error",
            text: async () => "boom",
        });
        global.fetch = fetchMock as unknown as typeof fetch;

        const client = new FinancialLearningWebhookClient();
        const res = await client.ingest(sampleIngest);

        expect(res).toEqual({ sent: false, skipped: false });
        expect(fetchMock).toHaveBeenCalledWith(
            "https://n8n.test/webhook/learning/ingest",
            expect.objectContaining({
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(sampleIngest),
            }),
        );
    });

    it("undo envía payload de regla o since y retorna métricas parseadas", async () => {
        process.env.N8N_LEARNING_UNDO_WEBHOOK_URL = "https://n8n.test/webhook/learning/undo";
        const fetchMock = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                success: true,
                mode: "rule",
                affectedRuleIds: ["aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"],
                rulesUpdated: 1,
                detectedRecalculated: 3,
            }),
        });
        global.fetch = fetchMock as unknown as typeof fetch;

        const client = new FinancialLearningWebhookClient();
        const res = await client.undo({
            mode: "rule",
            ruleId: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
            action: "suppress",
            triggeredByUserId: sampleIngest.userId,
        });

        expect(res).toEqual({
            success: true,
            mode: "rule",
            affectedRuleIds: ["aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"],
            rulesUpdated: 1,
            detectedRecalculated: 3,
        });
    });

    it("undo y rehabilitate lanzan error entendible si falta la env var", async () => {
        const client = new FinancialLearningWebhookClient();

        await expect(
            client.undo({
                mode: "rule",
                ruleId: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
                action: "suppress",
                triggeredByUserId: sampleIngest.userId,
            }),
        ).rejects.toThrow(/configurado/i);

        await expect(
            client.rehabilitate({
                ruleId: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
                triggeredByUserId: sampleIngest.userId,
            }),
        ).rejects.toThrow(/configurado/i);
    });

    it("rehabilitate envía ruleId y triggeredByUserId y retorna success", async () => {
        process.env.N8N_LEARNING_REHABILITATE_WEBHOOK_URL = "https://n8n.test/webhook/learning/rehabilitate";
        const fetchMock = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                success: true,
                rule: { id: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa", status: "ACTIVE" },
            }),
        });
        global.fetch = fetchMock as unknown as typeof fetch;

        const client = new FinancialLearningWebhookClient();
        const res = await client.rehabilitate({
            ruleId: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
            triggeredByUserId: sampleIngest.userId,
        });

        expect(res.success).toBe(true);
        expect(fetchMock).toHaveBeenCalledWith(
            "https://n8n.test/webhook/learning/rehabilitate",
            expect.objectContaining({ method: "POST" }),
        );
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest --config jest.unit.config.js __tests__/services/financial-learning-client.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `financial-learning-client.ts` and `background-task.ts`**

Create `src/infrastructure/n8n/financial-learning-client.ts`:

```ts
export type LearningSourceWorkflow = "financial-scanner" | "financial-extractor";

export interface LearningConfirmedSource {
    kind: "card" | "account";
    cardId: string | null;
    accountId: string | null;
    bankInstitutionId: string | null;
    bankName: string | null;
    cardType: "credit" | "debit" | null;
    lastFour: string | null;
}

export interface LearningConfirmedPayload {
    merchant: string | null;
    institutionId?: string | null;
    type: string;
    category: string | null;
    description: string;
    source?: LearningConfirmedSource | null;
}

export interface LearningIngestPayload {
    userId: string;
    sourceWorkflow: LearningSourceWorkflow;
    sourceTransactionRef: string;
    detected: Record<string, unknown>;
    confirmed: LearningConfirmedPayload;
}

export interface LearningIngestResult {
    sent: boolean;
    skipped: boolean;
}

export interface LearningUndoRuleRequest {
    mode: "rule";
    ruleId: string;
    action: "suppress" | "revert_previous";
    triggeredByUserId: string;
}

export interface LearningUndoSinceRequest {
    mode: "since";
    since: string;
    userId: string;
    scope: "PERSONAL";
    suppressCreated: boolean;
    triggeredByUserId: string;
}

export type LearningUndoRequest = LearningUndoRuleRequest | LearningUndoSinceRequest;

export interface LearningUndoResponse {
    success: boolean;
    mode: "rule" | "since";
    affectedRuleIds: string[];
    rulesUpdated: number;
    detectedRecalculated: number;
}

export interface LearningRehabilitateRequest {
    ruleId: string;
    triggeredByUserId: string;
}

export interface LearningRehabilitateResponse {
    success: boolean;
    rule?: Record<string, unknown> | null;
}

export interface IFinancialLearningWebhookClient {
    ingest(payload: LearningIngestPayload): Promise<LearningIngestResult>;
    undo(request: LearningUndoRequest): Promise<LearningUndoResponse>;
    rehabilitate(request: LearningRehabilitateRequest): Promise<LearningRehabilitateResponse>;
}

const INGEST_TIMEOUT_MS = 10_000;
const MUTATION_TIMEOUT_MS = 15_000;

function readErrorMessage(bodyText: string, fallbackStatus: number): string {
    try {
        const parsed = JSON.parse(bodyText) as { message?: unknown; error?: unknown };
        if (typeof parsed.message === "string" && parsed.message.trim()) return parsed.message.trim();
        if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error.trim();
    } catch {
        // Non-JSON error body; fall back to status message.
    }
    return `El servicio de aprendizaje respondió con error (${fallbackStatus}).`;
}

export class FinancialLearningWebhookClient implements IFinancialLearningWebhookClient {
    async ingest(payload: LearningIngestPayload): Promise<LearningIngestResult> {
        const url = process.env.N8N_LEARNING_INGEST_WEBHOOK_URL?.trim();
        if (!url) {
            return { sent: false, skipped: true };
        }

        try {
            const response = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(INGEST_TIMEOUT_MS),
            });

            if (!response.ok) {
                const detail = await response.text().catch(() => "");
                console.warn(
                    `[financial-learning] ingest webhook failed (${response.status}): ${detail.slice(0, 200)}`,
                );
                return { sent: false, skipped: false };
            }
            return { sent: true, skipped: false };
        } catch (error) {
            console.warn("[financial-learning] ingest webhook unreachable:", error);
            return { sent: false, skipped: false };
        }
    }

    async undo(request: LearningUndoRequest): Promise<LearningUndoResponse> {
        const url = process.env.N8N_LEARNING_UNDO_WEBHOOK_URL?.trim();
        if (!url) {
            throw new Error("El servicio de reversión de aprendizajes no está configurado.");
        }

        const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(request),
            signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
        });

        if (!response.ok) {
            const detail = await response.text().catch(() => "");
            throw new Error(readErrorMessage(detail, response.status));
        }

        const data = (await response.json()) as Partial<LearningUndoResponse> & { message?: string };
        if (data.success === false) {
            throw new Error(data.message || "No se pudo deshacer el aprendizaje.");
        }

        return {
            success: true,
            mode: data.mode ?? request.mode,
            affectedRuleIds: Array.isArray(data.affectedRuleIds) ? data.affectedRuleIds : [],
            rulesUpdated: typeof data.rulesUpdated === "number" ? data.rulesUpdated : 0,
            detectedRecalculated: typeof data.detectedRecalculated === "number" ? data.detectedRecalculated : 0,
        };
    }

    async rehabilitate(request: LearningRehabilitateRequest): Promise<LearningRehabilitateResponse> {
        const url = process.env.N8N_LEARNING_REHABILITATE_WEBHOOK_URL?.trim();
        if (!url) {
            throw new Error("El servicio de rehabilitación de aprendizajes no está configurado.");
        }

        const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(request),
            signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
        });

        if (!response.ok) {
            const detail = await response.text().catch(() => "");
            throw new Error(readErrorMessage(detail, response.status));
        }

        const data = (await response.json()) as Partial<LearningRehabilitateResponse> & { message?: string };
        if (data.success === false) {
            throw new Error(data.message || "No se pudo rehabilitar el aprendizaje.");
        }

        return {
            success: true,
            rule: data.rule ?? null,
        };
    }
}
```

Create `src/lib/background-task.ts`:

```ts
import { after } from "next/server";

/**
 * Schedules a non-blocking background task that survives serverless response
 * flushing in Next.js 16 via `after()`, falling back to a detached caught
 * promise outside a request scope (e.g. Jest unit tests).
 */
export function runInBackground(task: () => Promise<void>): void {
    const safeTask = async () => {
        try {
            await task();
        } catch (error) {
            console.warn("[background-task] task failed:", error);
        }
    };

    try {
        after(safeTask);
    } catch {
        void safeTask();
    }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest --config jest.unit.config.js __tests__/services/financial-learning-client.test.ts`
Expected: PASS (5/5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/infrastructure/n8n/financial-learning-client.ts src/lib/background-task.ts __tests__/services/financial-learning-client.test.ts
git commit -m "feat(learning): add fail-open n8n webhook client and background dispatcher"
```

---

### Task 4: `FinancialLearningService` & DI Container Wiring

**Files:**
- Create: `src/application/services/financial-learning-service.ts`
- Modify: `src/infrastructure/container.ts`
- Test: `__tests__/services/financial-learning-service.test.ts`

**Interfaces:**
- Consumes: `IFinancialLearningRuleRepository`, `IFinancialLearningWebhookClient`, `IBankCardRepository`, `IBankAccountRepository`, `IBankInstitutionRepository`, `IFinancialCategoryRepository`, `IFinancialInstitutionRepository`.
- Produces:
  - `FinancialLearningService` with methods:
    - `getPersonalRules(userId: UUID): Promise<FinancialLearningRule[]>`
    - `sendScannerConfirmationFeedback(input: ScannerFeedbackInput): Promise<void>`
    - `sendAiCaptureFeedback(input: AiCaptureFeedbackInput): Promise<void>`
    - `undoRule(userId: UUID, ruleId: UUID, action: "suppress" | "revert_previous"): Promise<LearningUndoResponse>`
    - `undoSince(userId: UUID, sinceIso: string, suppressCreated: boolean): Promise<LearningUndoResponse>`
    - `rehabilitateRule(userId: UUID, ruleId: UUID): Promise<LearningRehabilitateResponse>`
  - Exported singletons `financialLearningRuleRepository`, `financialLearningWebhookClient`, `financialLearningService` from `src/infrastructure/container.ts`.

- [ ] **Step 1: Write the failing test**

Create `__tests__/services/financial-learning-service.test.ts`:

```ts
import { FinancialLearningService } from "@/application/services/financial-learning-service";
import { InMemoryFinancialLearningRuleRepository } from "@/infrastructure/repositories/financial-learning-in-memory";
import type { IFinancialLearningWebhookClient } from "@/infrastructure/n8n/financial-learning-client";
import type { FinancialScannerTransaction, FinancialTransaction } from "@/domain/entities/financial";
import type { BankCard, BankInstitution } from "@/domain/entities/bank";
import type { AiExtraction } from "@/lib/validators/ai-capture-schemas";

const USER_A = "11111111-1111-4111-a111-111111111111";
const USER_B = "22222222-2222-4222-a222-222222222222";
const RULE_A = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const RULE_B = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const CARD_ID = "cccccccc-cccc-4ccc-accc-cccccccccccc";
const BANK_ID = "dddddddd-dddd-4ddd-addd-dddddddddddd";
const CAT_ID = "eeeeeeee-eeee-4eee-aeee-eeeeeeeeeeee";

describe("FinancialLearningService", () => {
    const makeWebhook = (): jest.Mocked<IFinancialLearningWebhookClient> => ({
        ingest: jest.fn().mockResolvedValue({ sent: true, skipped: false }),
        undo: jest.fn().mockResolvedValue({
            success: true,
            mode: "rule",
            affectedRuleIds: [RULE_A],
            rulesUpdated: 1,
            detectedRecalculated: 2,
        }),
        rehabilitate: jest.fn().mockResolvedValue({ success: true, rule: { id: RULE_A, status: "ACTIVE" } }),
    });

    it("construye payload de financial-scanner con raw_extraction, applied_rule_ids, type en minúsculas y source enriquecido", async () => {
        const webhook = makeWebhook();
        const ruleRepo = new InMemoryFinancialLearningRuleRepository();
        const card: BankCard = {
            id: CARD_ID,
            ownerUserId: USER_A,
            institutionId: BANK_ID,
            accountId: null,
            cardType: "CREDIT",
            lastFour: "9563",
            currency: "USD",
            status: "ACTIVE",
            isUnconfirmed: false,
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
            isDeleted: false,
        };
        const bank: BankInstitution = {
            id: BANK_ID,
            ownerUserId: USER_A,
            name: "Banco Pichincha",
            kind: "BANK",
            isUnconfirmed: false,
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
            isDeleted: false,
        };

        const service = new FinancialLearningService(ruleRepo, webhook, {
            bankCardRepo: { findById: jest.fn().mockResolvedValue(card) },
            bankAccountRepo: { findById: jest.fn().mockResolvedValue(null) },
            bankInstitutionRepo: { findById: jest.fn().mockResolvedValue(bank) },
            categoryRepo: { findById: jest.fn().mockResolvedValue({ id: CAT_ID, name: "Combustible" }) },
            institutionRepo: { findById: jest.fn().mockResolvedValue(null) },
        });

        const scannerTx: FinancialScannerTransaction = {
            id: "scan-1",
            ownerUserId: USER_A,
            originId: "gmail-msg-1",
            merchant: "Primax",
            type: "EXPENSE",
            category: "Combustible",
            description: "COMPRA EN COMERCIO",
            accounts: [{ type: "origen", account: "****4411" }],
            originStats: { from: "notificaciones@pichincha.com" },
            rawExtraction: { merchant: "PRIMAX ECUADOR", type: "expense", category: "Otros" },
            appliedRuleIds: [RULE_A],
            status: "DETECTED",
            createdAt: "2026-12-27T00:00:00.000Z",
            updatedAt: "2026-12-27T00:00:00.000Z",
            isDeleted: false,
        };

        const confirmedTx: FinancialTransaction = {
            id: "tx-1",
            ownerUserId: USER_A,
            type: "EXPENSE",
            status: "CONFIRMED",
            amount: 30,
            currency: "USD",
            merchant: "Primax",
            categoryId: CAT_ID,
            bankCardId: CARD_ID,
            bankInstitutionId: BANK_ID,
            description: "Compra de combustible",
            possibleDuplicate: false,
            date: "2026-12-27T12:00:00.000Z",
            createdAt: "2026-12-27T12:00:00.000Z",
            updatedAt: "2026-12-27T12:00:00.000Z",
            isDeleted: false,
        };

        await service.sendScannerConfirmationFeedback({
            userId: USER_A,
            scannerTx,
            confirmedTx,
        });

        expect(webhook.ingest).toHaveBeenCalledWith({
            userId: USER_A,
            sourceWorkflow: "financial-scanner",
            sourceTransactionRef: "gmail-msg-1",
            detected: {
                merchant: "Primax",
                type: "expense",
                category: "Combustible",
                description: "COMPRA EN COMERCIO",
                accounts: [{ type: "origen", account: "****4411" }],
                origin_stats: { from: "notificaciones@pichincha.com" },
                raw_extraction: { merchant: "PRIMAX ECUADOR", type: "expense", category: "Otros" },
                applied_rule_ids: [RULE_A],
            },
            confirmed: {
                merchant: "Primax",
                institutionId: null,
                type: "expense",
                category: "Combustible",
                description: "Compra de combustible",
                source: {
                    kind: "card",
                    cardId: CARD_ID,
                    accountId: null,
                    bankInstitutionId: BANK_ID,
                    bankName: "Banco Pichincha",
                    cardType: "credit",
                    lastFour: "9563",
                },
            },
        });
    });

    it("construye payload de financial-extractor preservando learning_trace", async () => {
        const webhook = makeWebhook();
        const ruleRepo = new InMemoryFinancialLearningRuleRepository();
        const service = new FinancialLearningService(ruleRepo, webhook);

        const extraction: AiExtraction = {
            type: "expense",
            title: "Café",
            amount: 5,
            currency: "USD",
            merchant_name: "Sweet & Coffee",
            institution_id: null,
            institution_name: "Sweet & Coffee",
            category_id: null,
            category_name: "Alimentación",
            account_id: null,
            account_name: null,
            account_number: null,
            is_credit_card: false,
            date: null,
            tags: null,
            notes: null,
            source: null,
            destination: null,
            learning_trace: {
                raw_extraction: { merchant_name: "sweet and coffee", type: "expense" },
                applied_rule_ids: [RULE_A],
            },
        };

        const confirmedTx: FinancialTransaction = {
            id: "tx-ai-1",
            ownerUserId: USER_A,
            type: "EXPENSE",
            status: "MANUAL",
            amount: 5,
            currency: "USD",
            merchant: "Sweet & Coffee",
            description: "Desayuno café",
            possibleDuplicate: false,
            date: "2026-12-27T12:00:00.000Z",
            createdAt: "2026-12-27T12:00:00.000Z",
            updatedAt: "2026-12-27T12:00:00.000Z",
            isDeleted: false,
        };

        await service.sendAiCaptureFeedback({
            userId: USER_A,
            extraction,
            confirmedTx,
            submittedCategoryName: "Alimentación",
        });

        expect(webhook.ingest).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: USER_A,
                sourceWorkflow: "financial-extractor",
                sourceTransactionRef: "tx-ai-1",
                detected: expect.objectContaining({
                    learning_trace: {
                        raw_extraction: { merchant_name: "sweet and coffee", type: "expense" },
                        applied_rule_ids: [RULE_A],
                    },
                }),
                confirmed: expect.objectContaining({
                    merchant: "Sweet & Coffee",
                    type: "expense",
                    category: "Alimentación",
                    description: "Desayuno café",
                }),
            }),
        );
    });

    it("rechaza undoRule y rehabilitateRule si la regla no pertenece al usuario como PERSONAL", async () => {
        const webhook = makeWebhook();
        const ruleRepo = new InMemoryFinancialLearningRuleRepository([
            {
                id: RULE_B,
                scope: "PERSONAL",
                ownerUserId: USER_B,
                ruleType: "MERCHANT_ALIAS",
                patternKey: "other",
                matchCriteria: {},
                resolutionPayload: {},
                status: "ACTIVE",
                confidenceScore: 1,
                confirmationCount: 1,
                hitCount: 0,
                contradictionCount: 0,
                promotedFromConsensus: false,
                version: 1,
                createdAt: "2026-12-27T00:00:00.000Z",
                updatedAt: "2026-12-27T00:00:00.000Z",
            },
        ]);
        const service = new FinancialLearningService(ruleRepo, webhook);

        await expect(service.undoRule(USER_A, RULE_B, "suppress")).rejects.toThrow(/no encontrada|autorizado/i);
        await expect(service.rehabilitateRule(USER_A, RULE_B)).rejects.toThrow(/no encontrada|autorizado/i);
        expect(webhook.undo).not.toHaveBeenCalled();
        expect(webhook.rehabilitate).not.toHaveBeenCalled();
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest --config jest.unit.config.js __tests__/services/financial-learning-service.test.ts`
Expected: FAIL — `financial-learning-service.ts` does not exist.

- [ ] **Step 3: Implement `FinancialLearningService` and wire `src/infrastructure/container.ts`**

Create `src/application/services/financial-learning-service.ts`:

```ts
import type { UUID } from "@/domain/core";
import type { FinancialScannerTransaction, FinancialTransaction } from "@/domain/entities/financial";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";
import type { IFinancialLearningRuleRepository } from "@/domain/repositories/financial-learning";
import type { BankAccount, BankCard, BankInstitution } from "@/domain/entities/bank";
import type { AiExtraction } from "@/lib/validators/ai-capture-schemas";
import type {
    IFinancialLearningWebhookClient,
    LearningConfirmedPayload,
    LearningConfirmedSource,
    LearningRehabilitateResponse,
    LearningUndoResponse,
} from "@/infrastructure/n8n/financial-learning-client";

export interface LearningCatalogLookups {
    bankCardRepo?: { findById(id: UUID): Promise<BankCard | null> };
    bankAccountRepo?: { findById(id: UUID): Promise<BankAccount | null> };
    bankInstitutionRepo?: { findById(id: UUID): Promise<BankInstitution | null> };
    categoryRepo?: { findById(id: UUID): Promise<{ id?: UUID; name: string } | null> };
    institutionRepo?: { findById(id: UUID): Promise<{ id?: UUID; name: string } | null> };
}

export interface ScannerFeedbackInput {
    userId: UUID;
    scannerTx: FinancialScannerTransaction;
    confirmedTx: FinancialTransaction;
    submittedCategoryName?: string | null;
    submittedInstitutionName?: string | null;
}

export interface AiCaptureFeedbackInput {
    userId: UUID;
    extraction: AiExtraction | Record<string, unknown>;
    confirmedTx: FinancialTransaction;
    submittedCategoryName?: string | null;
    submittedInstitutionName?: string | null;
}

function normalizeLower(value: string | null | undefined): string | null {
    const trimmed = value?.trim();
    return trimmed ? trimmed.toLowerCase() : null;
}

function toCardType(value: string | null | undefined): "credit" | "debit" | null {
    const lower = normalizeLower(value);
    if (lower === "credit" || lower === "debit") return lower;
    return null;
}

export class FinancialLearningService {
    constructor(
        private readonly ruleRepo: IFinancialLearningRuleRepository,
        private readonly webhookClient: IFinancialLearningWebhookClient,
        private readonly lookups: LearningCatalogLookups = {},
    ) {}

    async getPersonalRules(userId: UUID): Promise<FinancialLearningRule[]> {
        return this.ruleRepo.findPersonalByOwnerId(userId);
    }

    async sendScannerConfirmationFeedback(input: ScannerFeedbackInput): Promise<void> {
        const { userId, scannerTx, confirmedTx, submittedCategoryName, submittedInstitutionName } = input;
        const confirmed = await this.buildConfirmedPayload(
            confirmedTx,
            submittedCategoryName,
            submittedInstitutionName,
        );

        await this.webhookClient.ingest({
            userId,
            sourceWorkflow: "financial-scanner",
            sourceTransactionRef: scannerTx.originId || scannerTx.id,
            detected: {
                merchant: scannerTx.merchant ?? null,
                type: normalizeLower(scannerTx.type),
                category: scannerTx.category ?? null,
                description: scannerTx.description ?? null,
                accounts: scannerTx.accounts ?? [],
                origin_stats: scannerTx.originStats ?? null,
                raw_extraction: scannerTx.rawExtraction ?? null,
                applied_rule_ids: scannerTx.appliedRuleIds ?? [],
            },
            confirmed,
        });
    }

    async sendAiCaptureFeedback(input: AiCaptureFeedbackInput): Promise<void> {
        const { userId, extraction, confirmedTx, submittedCategoryName, submittedInstitutionName } = input;
        const confirmed = await this.buildConfirmedPayload(
            confirmedTx,
            submittedCategoryName,
            submittedInstitutionName,
        );

        await this.webhookClient.ingest({
            userId,
            sourceWorkflow: "financial-extractor",
            sourceTransactionRef: confirmedTx.id,
            detected: { ...(extraction as Record<string, unknown>) },
            confirmed,
        });
    }

    async undoRule(
        userId: UUID,
        ruleId: UUID,
        action: "suppress" | "revert_previous",
    ): Promise<LearningUndoResponse> {
        const existing = await this.ruleRepo.findPersonalById(ruleId, userId);
        if (!existing) {
            throw new Error("Regla de aprendizaje no encontrada o no autorizada.");
        }

        return this.webhookClient.undo({
            mode: "rule",
            ruleId,
            action,
            triggeredByUserId: userId,
        });
    }

    async undoSince(
        userId: UUID,
        sinceIso: string,
        suppressCreated: boolean,
    ): Promise<LearningUndoResponse> {
        return this.webhookClient.undo({
            mode: "since",
            since: sinceIso,
            userId,
            scope: "PERSONAL",
            suppressCreated,
            triggeredByUserId: userId,
        });
    }

    async rehabilitateRule(
        userId: UUID,
        ruleId: UUID,
    ): Promise<LearningRehabilitateResponse> {
        const existing = await this.ruleRepo.findPersonalById(ruleId, userId);
        if (!existing) {
            throw new Error("Regla de aprendizaje no encontrada o no autorizada.");
        }

        return this.webhookClient.rehabilitate({
            ruleId,
            triggeredByUserId: userId,
        });
    }

    private async buildConfirmedPayload(
        confirmedTx: FinancialTransaction,
        submittedCategoryName?: string | null,
        submittedInstitutionName?: string | null,
    ): Promise<LearningConfirmedPayload> {
        const [resolvedCategory, resolvedInstitution, source] = await Promise.all([
            submittedCategoryName?.trim()
                ? Promise.resolve(submittedCategoryName.trim())
                : this.resolveCategoryName(confirmedTx.categoryId),
            confirmedTx.merchant?.trim() || submittedInstitutionName?.trim()
                ? Promise.resolve((confirmedTx.merchant?.trim() || submittedInstitutionName?.trim()) ?? null)
                : this.resolveInstitutionName(confirmedTx.institutionId),
            this.resolveConfirmedSource(confirmedTx),
        ]);

        return {
            merchant: resolvedInstitution,
            institutionId: confirmedTx.institutionId ?? null,
            type: confirmedTx.type.toLowerCase(),
            category: resolvedCategory,
            description: confirmedTx.description,
            source,
        };
    }

    private async resolveCategoryName(categoryId?: UUID | null): Promise<string | null> {
        if (!categoryId || !this.lookups.categoryRepo) return null;
        try {
            const cat = await this.lookups.categoryRepo.findById(categoryId);
            return cat?.name ?? null;
        } catch {
            return null;
        }
    }

    private async resolveInstitutionName(institutionId?: UUID | null): Promise<string | null> {
        if (!institutionId || !this.lookups.institutionRepo) return null;
        try {
            const inst = await this.lookups.institutionRepo.findById(institutionId);
            return inst?.name ?? null;
        } catch {
            return null;
        }
    }

    private async resolveBankName(bankInstitutionId?: UUID | null): Promise<string | null> {
        if (!bankInstitutionId || !this.lookups.bankInstitutionRepo) return null;
        try {
            const bank = await this.lookups.bankInstitutionRepo.findById(bankInstitutionId);
            return bank?.name ?? null;
        } catch {
            return null;
        }
    }

    private async resolveConfirmedSource(
        tx: FinancialTransaction,
    ): Promise<LearningConfirmedSource | null> {
        if (tx.bankCardId) {
            const card = this.lookups.bankCardRepo
                ? await this.lookups.bankCardRepo.findById(tx.bankCardId).catch(() => null)
                : null;
            const bankInstitutionId = card?.institutionId ?? tx.bankInstitutionId ?? null;
            const bankName = card?.institutionName ?? (await this.resolveBankName(bankInstitutionId));
            return {
                kind: "card",
                cardId: tx.bankCardId,
                accountId: card?.accountId ?? tx.bankSourceAccountId ?? null,
                bankInstitutionId,
                bankName,
                cardType: toCardType(card?.cardType) ?? (tx.paidWithCredit ? "credit" : null),
                lastFour: card?.lastFour ?? null,
            };
        }

        if (tx.bankSourceAccountId) {
            const account = this.lookups.bankAccountRepo
                ? await this.lookups.bankAccountRepo.findById(tx.bankSourceAccountId).catch(() => null)
                : null;
            const bankInstitutionId = account?.institutionId ?? tx.bankInstitutionId ?? null;
            const bankName = account?.institutionName ?? (await this.resolveBankName(bankInstitutionId));
            return {
                kind: "account",
                cardId: null,
                accountId: tx.bankSourceAccountId,
                bankInstitutionId,
                bankName,
                cardType: null,
                lastFour: account?.lastFour ?? null,
            };
        }

        return null;
    }
}
```

Wire in `src/infrastructure/container.ts`:
- Import `InMemoryFinancialLearningRuleRepository`, `SupabaseFinancialLearningRuleRepository`, `FinancialLearningWebhookClient`, and `FinancialLearningService`.
- Export `financialLearningRuleRepository`, `financialLearningWebhookClient`, and `financialLearningService` wired with `{ bankCardRepo: bankCardRepository, bankAccountRepo: bankAccountRepository, bankInstitutionRepo: bankInstitutionRepository, categoryRepo: financialCategoryRepository, institutionRepo: financialInstitutionRepository }`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest --config jest.unit.config.js __tests__/services/financial-learning-service.test.ts`
Expected: PASS (3/3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/application/services/financial-learning-service.ts src/infrastructure/container.ts __tests__/services/financial-learning-service.test.ts
git commit -m "feat(learning): add FinancialLearningService and wire container"
```

---

### Task 5: Connect Scanner Inbox, AI Capture Save, and Learning Server Actions

**Files:**
- Modify: `src/app/actions/financial-inbox.ts:50-80`
- Modify: `src/app/actions/financial-transactions.ts:150-185`
- Create: `src/lib/validators/financial-learning-schemas.ts`
- Create: `src/app/actions/financial-learning.ts`
- Test: `__tests__/services/financial-learning-actions.test.ts`

**Interfaces:**
- Consumes: `financialLearningService` from `@/infrastructure/container`; `runInBackground` from `@/lib/background-task`; `requireUserId` from `@/infrastructure/supabase/auth-user`.
- Produces:
  - `getLearningRulesAction()`
  - `undoLearningRuleAction({ ruleId, action })`
  - `undoLearningSinceAction({ since, suppressCreated })`
  - `rehabilitateLearningRuleAction({ ruleId })`

- [ ] **Step 1: Write the failing test**

Create `__tests__/services/financial-learning-actions.test.ts`:

```ts
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/infrastructure/supabase/auth-user", () => ({
    requireUserId: jest.fn(),
}));
jest.mock("@/infrastructure/supabase/server", () => ({
    createClient: jest.fn(),
}));
jest.mock("@/lib/background-task", () => ({
    runInBackground: jest.fn((fn: () => Promise<void>) => {
        void fn().catch(() => {});
    }),
}));
jest.mock("@/infrastructure/container", () => ({
    financialInboxService: {
        getScannerTransactionById: jest.fn(),
        mapAndConfirmTransaction: jest.fn(),
    },
    financialTransactionService: {
        createTransaction: jest.fn(),
    },
    financialLearningService: {
        getPersonalRules: jest.fn(),
        sendScannerConfirmationFeedback: jest.fn(),
        sendAiCaptureFeedback: jest.fn(),
        undoRule: jest.fn(),
        undoSince: jest.fn(),
        rehabilitateRule: jest.fn(),
    },
}));

import { revalidatePath } from "next/cache";
import { requireUserId } from "@/infrastructure/supabase/auth-user";
import { createClient } from "@/infrastructure/supabase/server";
import {
    financialInboxService,
    financialTransactionService,
    financialLearningService,
} from "@/infrastructure/container";
import { mapInboxTransactionAction } from "@/app/actions/financial-inbox";
import { createTransactionAction } from "@/app/actions/financial-transactions";
import {
    getLearningRulesAction,
    undoLearningRuleAction,
    undoLearningSinceAction,
    rehabilitateLearningRuleAction,
} from "@/app/actions/financial-learning";

const USER_ID = "11111111-1111-4111-a111-111111111111";
const SCAN_ID = "22222222-2222-4222-a222-222222222222";
const RULE_ID = "33333333-3333-4333-a333-333333333333";

describe("Financial learning Server Actions wiring", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (requireUserId as jest.Mock).mockResolvedValue(USER_ID);
        (createClient as jest.Mock).mockResolvedValue({
            auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: USER_ID } }, error: null }) },
        });
    });

    it("mapInboxTransactionAction confirma y dispara feedback de scanner sin fallar si ingest rechaza", async () => {
        const scannerTx = { id: SCAN_ID, ownerUserId: USER_ID, merchant: "PRIMAX", rawExtraction: { merchant: "PRIMAX" }, appliedRuleIds: [] };
        const createdTx = { id: "tx-1", ownerUserId: USER_ID, type: "EXPENSE", description: "Combustible" };
        (financialInboxService.getScannerTransactionById as jest.Mock).mockResolvedValue(scannerTx);
        (financialInboxService.mapAndConfirmTransaction as jest.Mock).mockResolvedValue(createdTx);
        (financialLearningService.sendScannerConfirmationFeedback as jest.Mock).mockRejectedValue(new Error("n8n down"));

        const res = await mapInboxTransactionAction({
            scannerTransactionId: SCAN_ID,
            description: "Combustible",
            type: "EXPENSE",
            institutionName: "Primax",
            categoryName: "Combustible",
        });

        expect(res).toEqual({ success: true, data: createdTx });
        expect(financialLearningService.sendScannerConfirmationFeedback).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: USER_ID,
                scannerTx,
                confirmedTx: createdTx,
            }),
        );
    });

    it("createTransactionAction dispara feedback AI solo cuando originStats.source es AI_TEXT o AI_VOICE", async () => {
        const createdTx = { id: "tx-ai", ownerUserId: USER_ID, type: "EXPENSE", description: "Café" };
        (financialTransactionService.createTransaction as jest.Mock).mockResolvedValue(createdTx);
        (financialLearningService.sendAiCaptureFeedback as jest.Mock).mockResolvedValue(undefined);

        await createTransactionAction({
            type: "EXPENSE",
            status: "MANUAL",
            amount: 5,
            currency: "USD",
            description: "Café",
            date: "2026-12-27T12:00:00.000Z",
            originStats: {
                source: "AI_TEXT",
                extraction: { merchant_name: "Sweet", learning_trace: { raw_extraction: {}, applied_rule_ids: [] } },
            },
        });

        expect(financialLearningService.sendAiCaptureFeedback).toHaveBeenCalledTimes(1);

        jest.clearAllMocks();
        (requireUserId as jest.Mock).mockResolvedValue(USER_ID);
        (financialTransactionService.createTransaction as jest.Mock).mockResolvedValue(createdTx);

        await createTransactionAction({
            type: "EXPENSE",
            status: "MANUAL",
            amount: 10,
            currency: "USD",
            description: "Manual puro",
            date: "2026-12-27T12:00:00.000Z",
        });

        expect(financialLearningService.sendAiCaptureFeedback).not.toHaveBeenCalled();
    });

    it("undoLearningRuleAction, undoLearningSinceAction y rehabilitateLearningRuleAction validan, ejecutan y revalidan", async () => {
        (financialLearningService.undoRule as jest.Mock).mockResolvedValue({
            success: true, mode: "rule", affectedRuleIds: [RULE_ID], rulesUpdated: 1, detectedRecalculated: 2,
        });
        (financialLearningService.undoSince as jest.Mock).mockResolvedValue({
            success: true, mode: "since", affectedRuleIds: [RULE_ID], rulesUpdated: 1, detectedRecalculated: 1,
        });
        (financialLearningService.rehabilitateRule as jest.Mock).mockResolvedValue({ success: true, rule: { id: RULE_ID } });
        (financialLearningService.getPersonalRules as jest.Mock).mockResolvedValue([]);

        const listRes = await getLearningRulesAction();
        expect(listRes).toEqual({ success: true, data: [] });

        const undoRuleRes = await undoLearningRuleAction({ ruleId: RULE_ID, action: "suppress" });
        expect(undoRuleRes.success).toBe(true);
        expect(revalidatePath).toHaveBeenCalledWith("/financial/settings");
        expect(revalidatePath).toHaveBeenCalledWith("/financial/scans");

        const undoSinceRes = await undoLearningSinceAction({
            since: "2026-12-26T00:00:00.000Z",
            suppressCreated: true,
        });
        expect(undoSinceRes.success).toBe(true);

        const rehabRes = await rehabilitateLearningRuleAction({ ruleId: RULE_ID });
        expect(rehabRes.success).toBe(true);
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest --config jest.unit.config.js __tests__/services/financial-learning-actions.test.ts`
Expected: FAIL — `src/app/actions/financial-learning.ts` does not exist and inbox/create actions do not trigger feedback yet.

- [ ] **Step 3: Implement Zod validators, `financial-learning.ts` actions, and wire `financial-inbox.ts` + `financial-transactions.ts`**

1. Create `src/lib/validators/financial-learning-schemas.ts`:

```ts
import { z } from "zod";

export const undoLearningRuleSchema = z.object({
    ruleId: z.string().uuid("ID de regla inválido"),
    action: z.enum(["suppress", "revert_previous"]).default("suppress"),
});

export const undoLearningSinceSchema = z.object({
    since: z.string().refine((val) => !Number.isNaN(Date.parse(val)), {
        message: "Fecha inválida. Usa formato ISO 8601",
    }),
    suppressCreated: z.boolean().default(true),
});

export const rehabilitateLearningRuleSchema = z.object({
    ruleId: z.string().uuid("ID de regla inválido"),
});
```

2. Create `src/app/actions/financial-learning.ts`:

```ts
"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { financialLearningService } from "@/infrastructure/container";
import { requireUserId } from "@/infrastructure/supabase/auth-user";
import {
    rehabilitateLearningRuleSchema,
    undoLearningRuleSchema,
    undoLearningSinceSchema,
} from "@/lib/validators/financial-learning-schemas";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";
import type { LearningUndoResponse } from "@/infrastructure/n8n/financial-learning-client";

export type LearningActionResult<T> =
    | { success: true; data: T }
    | { success: false; error: string };

function formatZodError(error: z.ZodError): string {
    return error.issues.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ");
}

export async function getLearningRulesAction(): Promise<LearningActionResult<FinancialLearningRule[]>> {
    try {
        const userId = await requireUserId();
        const rules = await financialLearningService.getPersonalRules(userId);
        return { success: true, data: rules };
    } catch (error) {
        console.error("Error fetching learning rules:", error);
        return { success: false, error: (error as Error).message };
    }
}

export async function undoLearningRuleAction(input: {
    ruleId: string;
    action?: "suppress" | "revert_previous";
}): Promise<LearningActionResult<{ result: LearningUndoResponse; rules: FinancialLearningRule[] }>> {
    try {
        const validated = undoLearningRuleSchema.parse(input);
        const userId = await requireUserId();
        const result = await financialLearningService.undoRule(userId, validated.ruleId, validated.action);
        const rules = await financialLearningService.getPersonalRules(userId);

        revalidatePath("/financial/settings");
        revalidatePath("/financial/scans");

        return { success: true, data: { result, rules } };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validación fallida: ${formatZodError(error)}` };
        }
        console.error("Error undoing learning rule:", error);
        return { success: false, error: (error as Error).message };
    }
}

export async function undoLearningSinceAction(input: {
    since: string;
    suppressCreated?: boolean;
}): Promise<LearningActionResult<{ result: LearningUndoResponse; rules: FinancialLearningRule[] }>> {
    try {
        const validated = undoLearningSinceSchema.parse(input);
        const userId = await requireUserId();
        const sinceIso = new Date(validated.since).toISOString();
        const result = await financialLearningService.undoSince(userId, sinceIso, validated.suppressCreated);
        const rules = await financialLearningService.getPersonalRules(userId);

        revalidatePath("/financial/settings");
        revalidatePath("/financial/scans");

        return { success: true, data: { result, rules } };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validación fallida: ${formatZodError(error)}` };
        }
        console.error("Error undoing learning rules since date:", error);
        return { success: false, error: (error as Error).message };
    }
}

export async function rehabilitateLearningRuleAction(input: {
    ruleId: string;
}): Promise<LearningActionResult<{ rules: FinancialLearningRule[] }>> {
    try {
        const validated = rehabilitateLearningRuleSchema.parse(input);
        const userId = await requireUserId();
        await financialLearningService.rehabilitateRule(userId, validated.ruleId);
        const rules = await financialLearningService.getPersonalRules(userId);

        revalidatePath("/financial/settings");
        revalidatePath("/financial/scans");

        return { success: true, data: { rules } };
    } catch (error) {
        if (error instanceof z.ZodError) {
            return { success: false, error: `Validación fallida: ${formatZodError(error)}` };
        }
        console.error("Error rehabilitating learning rule:", error);
        return { success: false, error: (error as Error).message };
    }
}
```

3. Update `src/app/actions/financial-inbox.ts`:
   - Import `financialLearningService` from `@/infrastructure/container` and `runInBackground` from `@/lib/background-task`.
   - In `mapInboxTransactionAction`: fetch `const scannerTx = await financialInboxService.getScannerTransactionById(validated.scannerTransactionId, userId).catch(() => null);` before `mapAndConfirmTransaction`, and right after `revalidatePath("/financial/scans")`, if `scannerTx` exists call:

```ts
        if (scannerTx) {
            runInBackground(() =>
                financialLearningService.sendScannerConfirmationFeedback({
                    userId,
                    scannerTx,
                    confirmedTx: result,
                    submittedCategoryName: validated.categoryName ?? null,
                    submittedInstitutionName: validated.institutionName ?? null,
                }),
            );
        }
```

4. Update `src/app/actions/financial-transactions.ts`:
   - Import `financialLearningService` from `@/infrastructure/container` and `runInBackground` from `@/lib/background-task`.
   - In `createTransactionAction`, right after `const result = await financialTransactionService.createTransaction(...)`:

```ts
        const originStats = validated.originStats;
        const captureSource = originStats?.source;
        const rawExtraction = originStats?.extraction;
        if (
            (captureSource === "AI_TEXT" || captureSource === "AI_VOICE") &&
            rawExtraction &&
            typeof rawExtraction === "object"
        ) {
            runInBackground(() =>
                financialLearningService.sendAiCaptureFeedback({
                    userId,
                    extraction: rawExtraction as Record<string, unknown>,
                    confirmedTx: result,
                    submittedCategoryName: validated.categoryName ?? null,
                    submittedInstitutionName: validated.institutionName ?? null,
                }),
            );
        }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest --config jest.unit.config.js __tests__/services/financial-learning-actions.test.ts`
Expected: PASS (3/3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/validators/financial-learning-schemas.ts src/app/actions/financial-learning.ts src/app/actions/financial-inbox.ts src/app/actions/financial-transactions.ts __tests__/services/financial-learning-actions.test.ts
git commit -m "feat(learning): wire ingest fire-and-forget and learning server actions"
```

---

### Task 6: Financial Settings "Aprendizajes" Tab (`learning-rule-display` + `LearningRulesManager`)

**Files:**
- Create: `src/presentation/financial/lib/learning-rule-display.ts`
- Create: `src/presentation/financial/components/settings/LearningRulesManager.tsx`
- Modify: `src/presentation/financial/components/settings/SettingsDashboard.tsx`
- Modify: `src/app/financial/settings/page.tsx`
- Test: `__tests__/services/learning-rule-display.test.ts`
- Test: `__tests__/components/learning-rules-manager.test.tsx`

**Interfaces:**
- Consumes: `FinancialLearningRule` from `@/domain/entities/financial-learning`; `undoLearningRuleAction`, `undoLearningSinceAction`, `rehabilitateLearningRuleAction` from `@/app/actions/financial-learning`.
- Produces:
  - `formatLearningRule(rule: FinancialLearningRule): LearningRuleDisplay`
  - `<LearningRulesManager initialRules={learningRules} />` rendered inside `<SettingsDashboard ... initialLearningRules={learningRules} />`

- [ ] **Step 1: Write the failing tests**

Create `__tests__/services/learning-rule-display.test.ts`:

```ts
import { formatLearningRule } from "@/presentation/financial/lib/learning-rule-display";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";

function baseRule(overrides: Partial<FinancialLearningRule>): FinancialLearningRule {
    return {
        id: "r1",
        scope: "PERSONAL",
        ownerUserId: "u1",
        ruleType: "MERCHANT_ALIAS",
        patternKey: "primax ecuador",
        matchCriteria: { raw_sample: "PRIMAX ECUADOR" },
        resolutionPayload: {
            canonical_merchant_name: "Primax",
            default_category_name: "Combustible",
            forced_tx_type: "expense",
            default_title: "Compra de combustible",
        },
        status: "ACTIVE",
        confidenceScore: 1,
        confirmationCount: 2,
        hitCount: 5,
        contradictionCount: 0,
        promotedFromConsensus: false,
        version: 2,
        createdAt: "2026-12-26T10:00:00.000Z",
        updatedAt: "2026-12-27T10:00:00.000Z",
        ...overrides,
    };
}

describe("formatLearningRule", () => {
    it("formatea MERCHANT_ALIAS con comercio, categoría, tipo y descripción fija", () => {
        const display = formatLearningRule(baseRule({}));
        expect(display.typeLabel).toBe("Comercio");
        expect(display.rawLabel).toBe("PRIMAX ECUADOR");
        expect(display.resolvedTitle).toBe("Primax");
        expect(display.tags).toEqual(
            expect.arrayContaining([
                "Categoría: Combustible",
                "Tipo: Gasto",
                "Descripción fija: «Compra de combustible»",
            ]),
        );
    });

    it("formatea ACCOUNT_MAPPING Nivel 1 y acct_mask de forma humana", () => {
        const l1 = formatLearningRule(
            baseRule({
                ruleType: "ACCOUNT_MAPPING",
                patternKey: "acct|bank:pichincha|role:origen|mask:4411",
                matchCriteria: { level: 1, raw_mask: "****4411", bank_hint: "Banco Pichincha" },
                resolutionPayload: {
                    target_kind: "card",
                    bank_name: "Banco Pichincha",
                    card_type: "credit",
                    last_four: "9563",
                    canonical_account_display: "****9563",
                },
            }),
        );
        expect(l1.typeLabel).toBe("Cuenta / Tarjeta");
        expect(l1.rawLabel).toContain("4411");
        expect(l1.resolvedTitle).toContain("Banco Pichincha");
        expect(l1.resolvedTitle).toContain("9563");

        const maskAlias = formatLearningRule(
            baseRule({
                ruleType: "ACCOUNT_MAPPING",
                status: "PENDING_CONFIRMATION",
                patternKey: "acct_mask|role:origen|mask:0361",
                matchCriteria: { level: "mask_alias", raw_mask: "0361" },
                resolutionPayload: {
                    target_kind: "card",
                    bank_name: "Produbanco",
                    card_type: "debit",
                    last_four: "8361",
                },
            }),
        );
        expect(maskAlias.rawLabel).toContain("0361");
        expect(maskAlias.tags).toEqual(expect.arrayContaining(["Corrección de dígitos"]));
    });
});
```

Create `__tests__/components/learning-rules-manager.test.tsx`:

```tsx
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { LearningRulesManager } from "@/presentation/financial/components/settings/LearningRulesManager";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";

jest.mock("sonner", () => ({
    toast: { success: jest.fn(), error: jest.fn() },
}));

jest.mock("@/app/actions/financial-learning", () => ({
    undoLearningRuleAction: jest.fn(),
    undoLearningSinceAction: jest.fn(),
    rehabilitateLearningRuleAction: jest.fn(),
}));

import {
    undoLearningRuleAction,
    undoLearningSinceAction,
    rehabilitateLearningRuleAction,
} from "@/app/actions/financial-learning";

const RULES: FinancialLearningRule[] = [
    {
        id: "11111111-1111-4111-a111-111111111111",
        scope: "PERSONAL",
        ownerUserId: "u1",
        ruleType: "MERCHANT_ALIAS",
        patternKey: "primax ecuador",
        matchCriteria: { raw_sample: "PRIMAX ECUADOR" },
        resolutionPayload: {
            canonical_merchant_name: "Primax",
            default_category_name: "Combustible",
            forced_tx_type: "expense",
            default_title: "Compra de combustible",
        },
        status: "ACTIVE",
        confidenceScore: 1,
        confirmationCount: 3,
        hitCount: 5,
        contradictionCount: 0,
        promotedFromConsensus: false,
        version: 2,
        createdAt: "2026-12-26T10:00:00.000Z",
        updatedAt: "2026-12-27T10:00:00.000Z",
    },
    {
        id: "22222222-2222-4222-a222-222222222222",
        scope: "PERSONAL",
        ownerUserId: "u1",
        ruleType: "ACCOUNT_MAPPING",
        patternKey: "acct|bank:pichincha|role:origen|mask:4411",
        matchCriteria: { level: 1, raw_mask: "****4411", bank_hint: "Banco Pichincha" },
        resolutionPayload: {
            target_kind: "card",
            bank_name: "Banco Pichincha",
            card_type: "credit",
            last_four: "9563",
        },
        status: "SUPPRESSED",
        confidenceScore: 1,
        confirmationCount: 1,
        hitCount: 2,
        contradictionCount: 0,
        promotedFromConsensus: false,
        version: 1,
        createdAt: "2026-12-25T10:00:00.000Z",
        updatedAt: "2026-12-26T10:00:00.000Z",
    },
];

describe("LearningRulesManager", () => {
    beforeEach(() => jest.clearAllMocks());

    it("muestra KPIs, botón Revertir solo en version > 1 y Rehabilitar en SUPPRESSED", () => {
        render(<LearningRulesManager initialRules={RULES} />);

        expect(screen.getByText("Primax")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: /Revertir a v1/i })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: /Deshacer$/i })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: /Rehabilitar/i })).toBeInTheDocument();
    });

    it("filtra por tipo y ejecuta rehabilitateLearningRuleAction al pulsar Rehabilitar", async () => {
        (rehabilitateLearningRuleAction as jest.Mock).mockResolvedValue({
            success: true,
            data: { rules: RULES.map((r) => ({ ...r, status: "ACTIVE" })) },
        });

        render(<LearningRulesManager initialRules={RULES} />);
        fireEvent.click(screen.getByRole("button", { name: /^Cuentas y tarjetas$/i }));

        expect(screen.queryByText("Primax")).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: /Rehabilitar/i }));

        await waitFor(() => {
            expect(rehabilitateLearningRuleAction).toHaveBeenCalledWith({
                ruleId: "22222222-2222-4222-a222-222222222222",
            });
        });
    });

    it("ejecuta undoLearningRuleAction con revert_previous al confirmar", async () => {
        (undoLearningRuleAction as jest.Mock).mockResolvedValue({
            success: true,
            data: {
                result: { success: true, mode: "rule", affectedRuleIds: [RULES[0].id], rulesUpdated: 1, detectedRecalculated: 2 },
                rules: RULES,
            },
        });

        render(<LearningRulesManager initialRules={RULES} />);
        fireEvent.click(screen.getByRole("button", { name: /Revertir a v1/i }));
        fireEvent.click(screen.getByRole("button", { name: /Confirmar reversión/i }));

        await waitFor(() => {
            expect(undoLearningRuleAction).toHaveBeenCalledWith({
                ruleId: RULES[0].id,
                action: "revert_previous",
            });
        });
    });

    it("abre modal Deshacer desde fecha y llama undoLearningSinceAction", async () => {
        (undoLearningSinceAction as jest.Mock).mockResolvedValue({
            success: true,
            data: {
                result: { success: true, mode: "since", affectedRuleIds: [], rulesUpdated: 1, detectedRecalculated: 1 },
                rules: RULES,
            },
        });

        render(<LearningRulesManager initialRules={RULES} />);
        fireEvent.click(screen.getByRole("button", { name: /Deshacer desde fecha/i }));
        fireEvent.click(screen.getByRole("button", { name: /Deshacer aprendizajes/i }));

        await waitFor(() => {
            expect(undoLearningSinceAction).toHaveBeenCalledWith(
                expect.objectContaining({ suppressCreated: true }),
            );
        });
    });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx jest __tests__/services/learning-rule-display.test.ts __tests__/components/learning-rules-manager.test.tsx`
Expected: FAIL — modules do not exist.

- [ ] **Step 3: Implement `learning-rule-display.ts`, `LearningRulesManager.tsx`, and wire `SettingsDashboard.tsx` + `src/app/financial/settings/page.tsx`**

1. Create `src/presentation/financial/lib/learning-rule-display.ts`:

```ts
import type {
    AccountMappingResolutionPayload,
    FinancialLearningRule,
    LearningRuleStatus,
    MerchantAliasResolutionPayload,
} from "@/domain/entities/financial-learning";

export interface LearningRuleDisplay {
    typeLabel: string;
    statusLabel: string;
    statusTone: "active" | "pending" | "suppressed" | "disabled";
    rawLabel: string;
    resolvedTitle: string;
    tags: string[];
    searchableText: string;
}

const TX_TYPE_LABELS: Record<string, string> = {
    expense: "Gasto",
    income: "Ingreso",
    transfer: "Transferencia",
    payment: "Pago",
    refund: "Reembolso",
    withdrawal: "Retiro",
    deposit: "Depósito",
    fee: "Comisión",
    tax: "Impuesto",
    other: "Otro",
};

const STATUS_META: Record<LearningRuleStatus, { label: string; tone: LearningRuleDisplay["statusTone"] }> = {
    ACTIVE: { label: "Activa", tone: "active" },
    PENDING_CONFIRMATION: { label: "Pendiente", tone: "pending" },
    SUPPRESSED: { label: "Suprimida", tone: "suppressed" },
    DISABLED: { label: "Desactivada", tone: "disabled" },
};

function readString(obj: Record<string, unknown>, key: string): string | null {
    const val = obj[key];
    return typeof val === "string" && val.trim() ? val.trim() : null;
}

export function formatLearningRule(rule: FinancialLearningRule): LearningRuleDisplay {
    const status = STATUS_META[rule.status];

    if (rule.ruleType === "MERCHANT_ALIAS") {
        const payload = rule.resolutionPayload as MerchantAliasResolutionPayload;
        const rawLabel = readString(rule.matchCriteria, "raw_sample") ?? rule.patternKey;
        const resolvedTitle = payload.canonical_merchant_name?.trim() || rule.patternKey;
        const tags: string[] = [];

        if (payload.default_category_name) {
            tags.push(`Categoría: ${payload.default_category_name}`);
        }
        if (payload.forced_tx_type) {
            const label = TX_TYPE_LABELS[payload.forced_tx_type.toLowerCase()] ?? payload.forced_tx_type;
            tags.push(`Tipo: ${label}`);
        }
        if (payload.default_title) {
            tags.push(`Descripción fija: «${payload.default_title}»`);
        } else {
            const candidateTitle = readString(rule.matchCriteria, "candidate_title");
            const hitCount = Number(rule.matchCriteria.title_hit_count ?? 0);
            if (candidateTitle && hitCount > 0 && !rule.matchCriteria.title_varied) {
                tags.push(`Candidata descripción: «${candidateTitle}» (${hitCount}/2)`);
            }
        }
        if (rule.status === "SUPPRESSED") {
            tags.push("Bloqueada — no se volverá a aprender");
        }

        return {
            typeLabel: "Comercio",
            statusLabel: status.label,
            statusTone: status.tone,
            rawLabel,
            resolvedTitle,
            tags,
            searchableText: `${rawLabel} ${resolvedTitle} ${tags.join(" ")}`.toLowerCase(),
        };
    }

    const payload = rule.resolutionPayload as AccountMappingResolutionPayload;
    const rawMask = readString(rule.matchCriteria, "raw_mask");
    const bankHint = readString(rule.matchCriteria, "bank_hint");
    const isMaskAlias = rule.patternKey.startsWith("acct_mask|");
    const isLevel2 = rule.patternKey.startsWith("acct_default|");

    const rawLabel = isMaskAlias
        ? `Máscara •••• ${rawMask ?? rule.patternKey.split("mask:")[1] ?? ""}`.trim()
        : isLevel2
            ? `${bankHint || "Banco"} (por defecto)`
            : [bankHint, rawMask].filter(Boolean).join(" · ") || rule.patternKey;

    const kindLabel = payload.target_kind === "card"
        ? payload.card_type === "credit"
            ? "Tarjeta Crédito"
            : payload.card_type === "debit"
                ? "Tarjeta Débito"
                : "Tarjeta"
        : "Cuenta";

    const resolvedTitle = [
        kindLabel,
        payload.bank_name,
        payload.last_four ? `•••• ${payload.last_four}` : payload.canonical_account_display,
    ]
        .filter(Boolean)
        .join(" ");

    const tags: string[] = [];
    if (isMaskAlias) {
        tags.push("Corrección de dígitos");
    } else if (isLevel2) {
        tags.push("Nivel 2 · Preferencia por defecto");
    } else {
        tags.push("Nivel 1 · Máscara exacta");
    }
    if (rule.status === "PENDING_CONFIRMATION") {
        tags.push(`${rule.confirmationCount} / 2 confirmaciones para activar`);
    }
    if (rule.status === "DISABLED" && rule.contradictionCount > 0) {
        tags.push(`Desactivada por auto-freno (${rule.contradictionCount} contradicciones)`);
    }
    if (rule.status === "SUPPRESSED") {
        tags.push("Bloqueada — no se volverá a aprender");
    }

    return {
        typeLabel: "Cuenta / Tarjeta",
        statusLabel: status.label,
        statusTone: status.tone,
        rawLabel,
        resolvedTitle: resolvedTitle || payload.canonical_account_display || "Cuenta",
        tags,
        searchableText: `${rawLabel} ${resolvedTitle} ${tags.join(" ")}`.toLowerCase(),
    };
}
```

2. Create `src/presentation/financial/components/settings/LearningRulesManager.tsx` implementing the approved mockup (KPI strip, search input, type/status filter chips, rule cards with conditional `Revertir a v{N-1}` when `version > 1`, `Deshacer` with Radix `AlertDialog`, `Rehabilitar` for `SUPPRESSED`/`DISABLED`, and `Deshacer desde fecha…` Radix `Dialog` with 24h/7d/30d presets + `datetime-local` converted via `new Date(localValue).toISOString()` + `suppressCreated` checkbox + `sonner` toasts showing `rulesUpdated` & `detectedRecalculated`).
3. Update `src/presentation/financial/components/settings/SettingsDashboard.tsx`:
   - Add `initialLearningRules?: FinancialLearningRule[]` prop (default `[]`).
   - Change `TabsList` from `grid-cols-4` to `grid-cols-5` and add `<TabsTrigger value="learning">` with `<Sparkles className="w-4 h-4" />` + `<span className="hidden sm:inline font-medium">Aprendizajes</span>`.
   - Add `<TabsContent value="learning" className="mt-0"><LearningRulesManager initialRules={initialLearningRules} /></TabsContent>`.
4. Update `src/app/financial/settings/page.tsx`:
   - Call `getLearningRulesAction()` inside `Promise.all(...)` with safe fallback (`const learningRules = learningRulesResult.success ? learningRulesResult.data : [];`) and pass `initialLearningRules={learningRules}` to `<SettingsDashboard />`.

- [ ] **Step 4: Run component & display tests to verify they pass**

Run: `npx jest __tests__/services/learning-rule-display.test.ts __tests__/components/learning-rules-manager.test.tsx`
Expected: PASS.

- [ ] **Step 5: Full regression test suite and production build check**

Run:
```powershell
npx jest --config jest.unit.config.js
npm test
npm run build
```
Expected: All Jest suites PASS and `next build --webpack` exits with code 0.

- [ ] **Step 6: Commit**

```bash
git add src/presentation/financial/lib/learning-rule-display.ts src/presentation/financial/components/settings/LearningRulesManager.tsx src/presentation/financial/components/settings/SettingsDashboard.tsx src/app/financial/settings/page.tsx __tests__/services/learning-rule-display.test.ts __tests__/components/learning-rules-manager.test.tsx
git commit -m "feat(settings): add financial learning rules manager tab"
```
