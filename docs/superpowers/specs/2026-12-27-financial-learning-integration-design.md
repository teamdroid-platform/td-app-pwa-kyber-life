# Diseño: Integración del Motor de Aprendizaje Continuo (`financial-learning`) en KyberLife PWA

**Fecha:** 2026-12-27  
**Repositorio:** `td-app-pwa-kyber-life`  
**Motor remoto:** `td-wfm-n8n-automations` (`financial-learning-preview`, `financial-scanner-preview`, `financial-extractor-preview`)  
**Esquema Supabase requerido:** `001_financial_learning_schema.sql` (`financial_learning_rules`, `financial_learning_audit_log`, y columnas `raw_extraction` + `applied_rule_ids` en `financial_scanner_transactions`)

---

## 1. Objetivo y Alcance

Conectar los dos flujos de captura asistida por IA de KyberLife PWA (**Escaneos de correo** y **Captura IA por texto/voz**) con el motor determinístico `financial-learning` desplegado en n8n, y ofrecer al usuario una pestaña de gestión en **Configuración Financiera** para inspeccionar, deshacer y rehabilitar sus reglas personales de aprendizaje.

### Requisitos cubiertos
1. Declarar en `.env.example` las variables `N8N_LEARNING_INGEST_WEBHOOK_URL`, `N8N_LEARNING_UNDO_WEBHOOK_URL` y `N8N_LEARNING_REHABILITATE_WEBHOOK_URL`.
2. Al confirmar/mapear una transacción escaneada (`mapInboxTransactionAction`), disparar en **fire-and-forget** (sin bloquear ni fallar el guardado) `POST /webhook/learning/ingest` con `sourceWorkflow: "financial-scanner"`.
3. En captura IA por texto/voz (`aiExtractionSchema`, `TransactionAiWizard.tsx` y `createTransactionAction`), preservar `learning_trace` devuelto por `financial-extractor` y disparar en **fire-and-forget** `POST /webhook/learning/ingest` con `sourceWorkflow: "financial-extractor"` al guardar la transacción.
4. Añadir en **Configuración Financiera** una pestaña **Aprendizajes** para listar las reglas `PERSONAL` del usuario y ejecutar **Deshacer** (`suppress` y `revert_previous` cuando `version > 1`), **Deshacer desde fecha** (`mode: "since"`) y **Rehabilitar** (`POST /webhook/learning/rehabilitate`).

### Fuera de alcance (YAGNI)
- No se muestran ni editan reglas `GLOBAL` en la UI (solo reglas `PERSONAL` del usuario autenticado).
- No se crea un editor manual de reglas nuevas desde Ajustes Financieros: las reglas siguen naciendo exclusivamente del comportamiento real en Escaneos y Captura IA.
- No se añaden políticas RLS nuevas en este cambio: la lectura de `financial_learning_rules` se realiza estrictamente en servidor mediante `createServiceRoleClient()` acotado por `requireUserId()`.

---

## 2. Arquitectura General

```mermaid
flowchart LR
    subgraph Client["Cliente (React / Next.js)"]
        SW["TransactionScanWizard"]
        AIW["TransactionAiWizard"]
        LRM["SettingsDashboard > LearningRulesManager"]
    end

    subgraph Actions["Next.js Server Actions"]
        IA["mapInboxTransactionAction"]
        CA["createTransactionAction"]
        LA["financial-learning.ts (get / undo / rehabilitate)"]
    end

    subgraph AppLayer["Aplicación & Infraestructura"]
        FLS["FinancialLearningService"]
        FLC["FinancialLearningWebhookClient"]
        FLR["FinancialLearningRuleRepository (Service Role / InMemory)"]
    end

    subgraph External["Servicios Externos"]
        N8N["n8n financial-learning (/ingest, /undo, /rehabilitate)"]
        SB[("Supabase: financial_learning_rules & financial_scanner_transactions")]
    end

    SW --> IA
    AIW --> CA
    LRM --> LA

    IA -->|"after() fire-and-forget"| FLS
    CA -->|"after() fire-and-forget (si AI_TEXT / AI_VOICE)"| FLS
    LA --> FLS

    FLS --> FLC --> N8N
    FLS --> FLR --> SB
```

### Decisiones clave de arquitectura
1. **Capa dedicada y desacoplada**: `FinancialInboxService` y `FinancialTransactionService` permanecen enfocados en persistencia de negocio sin acoplarse a transporte HTTP ni a `next/server`. Toda la lógica de armado de feedback, validación de propiedad y llamadas a n8n vive en `FinancialLearningService` + `FinancialLearningWebhookClient`.
2. **Disparo en segundo plano con `after()` de `next/server`**:
   - En Vercel/Next.js 16, un `fetch` sin `await` puede abortarse al terminar la respuesta HTTP de la Server Action.
   - Un helper `runInBackground(task)` usa `after(task)` cuando existe contexto de request de Next.js y degrada de forma segura a `void task().catch(...)` fuera de request scope (por ejemplo, en tests Jest).
   - Cualquier error dentro de `task` se captura y registra con `console.warn`/`console.error`; nunca afecta ni retrasa el guardado de la transacción.
3. **Captura IA disparada en servidor dentro de `createTransactionAction`**:
   - `TransactionAiWizard.tsx` ya envía `originStats: { source: "AI_TEXT" | "AI_VOICE", capturedText, extraction }` a `createTransactionAction`.
   - Disparar el feedback desde el servidor tras crear la transacción evita un segundo round-trip autenticado desde el cliente (que `router.push("/financial/transactions")` podría cancelar) y comparte el mismo enriquecedor de `confirmed.source` que el flujo de Escaneos.
4. **Paridad exacta con `learning-core.js`**:
   - `confirmed.type` se normaliza siempre a minúsculas (`createdTx.type.toLowerCase()`, p. ej. `"expense"`, `"transfer"`, `"income"`), porque `learning-core.js` compara strings en minúsculas (`rawSrc.type !== confirmed.type`, `confirmed.type === 'expense'`).
   - `confirmed.source.cardType` se normaliza a minúsculas (`"credit"` | `"debit"` | `null`).

---

## 3. Variables de Entorno

En `.env.example`, se añade el bloque:

```env
# N8N webhooks for financial continuous learning & undo (optional)
# Ingest fails open when unset; undo/rehabilitate require these URLs to operate.
N8N_LEARNING_INGEST_WEBHOOK_URL=https://your-n8n-instance.com/webhook/learning/ingest
N8N_LEARNING_UNDO_WEBHOOK_URL=https://your-n8n-instance.com/webhook/learning/undo
N8N_LEARNING_REHABILITATE_WEBHOOK_URL=https://your-n8n-instance.com/webhook/learning/rehabilitate
```

---

## 4. Modelo de Dominio y Repositorios

### 4.1 Extensión de `FinancialScannerTransaction`
En `src/domain/entities/financial.ts`:
- `rawExtraction?: Record<string, unknown> | null;`
- `appliedRuleIds?: string[];`

En `src/infrastructure/repositories/supabase/supabase-financial-scanner-transaction-repository.ts`:
- `mapToEntity` mapea `raw_extraction` → `rawExtraction: row.raw_extraction ?? null` y `applied_rule_ids` → `appliedRuleIds: Array.isArray(row.applied_rule_ids) ? row.applied_rule_ids : []`.
- `mapToRow` y `update` preservan estos campos si están definidos (normalmente n8n escribe estos campos y la PWA los lee).

### 4.2 Entidad `FinancialLearningRule`
Nuevo archivo `src/domain/entities/financial-learning.ts`:

```ts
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

### 4.3 Repositorio `IFinancialLearningRuleRepository`
- `findPersonalByOwnerId(userId: UUID): Promise<FinancialLearningRule[]>` — ordena por `updated_at DESC`.
- `findPersonalById(ruleId: UUID, userId: UUID): Promise<FinancialLearningRule | null>` — filtra estrictamente `id = ruleId AND scope = 'PERSONAL' AND owner_user_id = userId`.
- Implementaciones:
  - `SupabaseFinancialLearningRuleRepository` (`src/infrastructure/repositories/supabase/supabase-financial-learning-rule-repository.ts`): usa `createServiceRoleClient()`.
  - `InMemoryFinancialLearningRuleRepository` (`src/infrastructure/repositories/financial-learning-in-memory.ts`): soporta modos `MOCK`/`MEMORY` y tests unitarios.
- Registrado en `src/infrastructure/container.ts` siguiendo el patrón `singleton(...)` existente.

---

## 5. Contratos Webhook y Cliente HTTP (`FinancialLearningWebhookClient`)

Nuevo archivo `src/infrastructure/n8n/financial-learning-client.ts`.

### 5.1 `POST /webhook/learning/ingest`
- **Timeout:** `10_000 ms`.
- **Fail-open:** Si `N8N_LEARNING_INGEST_WEBHOOK_URL` no está definida, retorna `{ sent: false, skipped: true }` sin error. Si `fetch` falla o responde `!ok`, registra `console.warn` con status/detalle truncado y retorna `{ sent: false }`.
- **Payload enviado:**
  ```ts
  export interface LearningIngestPayload {
      userId: string;
      sourceWorkflow: "financial-scanner" | "financial-extractor";
      sourceTransactionRef: string;
      detected: Record<string, unknown>;
      confirmed: {
          merchant: string | null;
          institutionId?: string | null;
          type: string; // lowercase: "expense", "transfer", "income", etc.
          category: string | null;
          description: string;
          source?: {
              kind: "card" | "account";
              cardId: string | null;
              accountId: string | null;
              bankInstitutionId: string | null;
              bankName: string | null;
              cardType: "credit" | "debit" | null;
              lastFour: string | null;
          } | null;
      };
  }
  ```

### 5.2 `POST /webhook/learning/undo`
- **Timeout:** `15_000 ms`.
- **Requiere env var:** `N8N_LEARNING_UNDO_WEBHOOK_URL`. Si falta o falla HTTP, lanza error controlado con mensaje entendible para el usuario.
- **Modos:**
  - Por regla: `{ mode: "rule", ruleId, action: "suppress" | "revert_previous", triggeredByUserId: userId }`
  - Por fecha: `{ mode: "since", since, userId, scope: "PERSONAL", suppressCreated, triggeredByUserId: userId }`
- **Respuesta esperada:** `{ success: true, mode, affectedRuleIds: string[], rulesUpdated: number, detectedRecalculated: number }`.

### 5.3 `POST /webhook/learning/rehabilitate`
- **Timeout:** `15_000 ms`.
- **Requiere env var:** `N8N_LEARNING_REHABILITATE_WEBHOOK_URL`.
- **Body:** `{ ruleId, triggeredByUserId: userId }`.
- **Respuesta esperada:** `{ success: true, rule: Record<string, unknown> }`.

---

## 6. Flujos de Ingesta

### 6.1 Confirmación de Escaneo (`financial-scanner`)
En `src/app/actions/financial-inbox.ts` (`mapInboxTransactionAction`):
1. Antes de confirmar, obtiene el snapshot de `scannerTx` vía `financialInboxService.getScannerTransactionById(validated.scannerTransactionId, userId)`.
2. Ejecuta `const result = await financialInboxService.mapAndConfirmTransaction(...)`.
3. Ejecuta `revalidatePath("/financial/scans")`.
4. Si `scannerTx` existe, dispara `runInBackground(() => financialLearningService.sendScannerConfirmationFeedback({ userId, scannerTx, confirmedTx: result, submittedCategoryName: validated.categoryName, submittedInstitutionName: validated.institutionName }))`.
5. `detected` incluye explícitamente:
   - `merchant: scannerTx.merchant ?? null`
   - `type: scannerTx.type ?? null`
   - `category: scannerTx.category ?? null`
   - `description: scannerTx.description ?? null`
   - `accounts: scannerTx.accounts ?? []`
   - `origin_stats: scannerTx.originStats ?? null`
   - `raw_extraction: scannerTx.rawExtraction ?? null`
   - `applied_rule_ids: scannerTx.appliedRuleIds ?? []`
6. `sourceTransactionRef`: `scannerTx.originId || scannerTx.id`.

### 6.2 Captura IA por Texto/Voz (`financial-extractor`)
1. **Esquema Zod (`src/lib/validators/ai-capture-schemas.ts`)**:
   - Se añade `looseLearningTrace`:
     ```ts
     const looseLearningTrace = z.object({
         raw_extraction: z.record(z.string(), z.unknown()).nullish().catch(null).default(null),
         applied_rule_ids: z.array(z.string().uuid()).nullish().catch([]).default([]),
     }).nullish().catch(null).default(null);
     ```
   - `extractionFieldsSchema` incluye `learning_trace: looseLearningTrace`.
   - `learning_trace` **no** se agrega a `EXTRACTION_KEYS`, garantizando que una respuesta vacía que solo traiga `learning_trace` siga siendo detectada por `isEmptyExtraction`.
2. **Wizard (`TransactionAiWizard.tsx`)**:
   - Ya adjunta `originStats: { source: method === "voice" ? "AI_VOICE" : "AI_TEXT", capturedText: sourceText ?? null, extraction }`.
   - Al preservar `learning_trace` en `AiExtraction`, viaja intacto dentro de `originStats.extraction` hacia `createTransactionAction`.
3. **Server Action (`src/app/actions/financial-transactions.ts` → `createTransactionAction`)**:
   - Tras `const result = await financialTransactionService.createTransaction(...)`, revisa si `validated.originStats` tiene `source === "AI_TEXT" || source === "AI_VOICE"` y `extraction` como objeto.
   - Si aplica, dispara `runInBackground(() => financialLearningService.sendAiCaptureFeedback({ userId, extraction, confirmedTx: result, submittedCategoryName: validated.categoryName, submittedInstitutionName: validated.institutionName }))`.
   - `sourceTransactionRef`: `result.id`.
   - `detected`: copia de los campos de `extraction` preservando `learning_trace` (`raw_extraction` y `applied_rule_ids`).

### 6.3 Enriquecimiento de `confirmed` (compartido)
`FinancialLearningService.buildConfirmedPayload(...)`:
- **merchant**: `confirmedTx.merchant` → `submittedInstitutionName` → lookup en `financialInstitutionRepository` por `confirmedTx.institutionId` → `null`.
- **category**: `submittedCategoryName` → lookup en `financialCategoryRepository` por `confirmedTx.categoryId` → `null`.
- **type**: `confirmedTx.type.toLowerCase()`.
- **description**: `confirmedTx.description`.
- **source**:
  - Si `confirmedTx.bankCardId`: busca la tarjeta en `bankCardRepository` y su emisor en `bankInstitutionRepository` → `{ kind: "card", cardId, accountId: card.accountId ?? confirmedTx.bankSourceAccountId ?? null, bankInstitutionId: card.institutionId ?? confirmedTx.bankInstitutionId ?? null, bankName, cardType: card.cardType?.toLowerCase() ?? null, lastFour: card.lastFour ?? null }`.
  - Si no hay `bankCardId` pero sí `confirmedTx.bankSourceAccountId`: busca la cuenta en `bankAccountRepository` y su emisor en `bankInstitutionRepository` → `{ kind: "account", cardId: null, accountId, bankInstitutionId: account.institutionId ?? confirmedTx.bankInstitutionId ?? null, bankName, cardType: null, lastFour: account.lastFour ?? null }`.
  - En otro caso: `null`.

---

## 7. Sección de Aprendizajes en Ajustes Financieros

### 7.1 Server Actions (`src/app/actions/financial-learning.ts`)
- `getLearningRulesAction()`: `requireUserId()` → `financialLearningService.getPersonalRules(userId)`.
- `undoLearningRuleAction(input)`: valida con Zod `{ ruleId: uuid, action: "suppress" | "revert_previous" }`, verifica propiedad (`findPersonalById`), invoca `webhookClient.undo(...)`, revalida `/financial/settings` y `/financial/scans`, y retorna `{ success: true, data: { result, rules } }`.
- `undoLearningSinceAction(input)`: valida `{ since: ISO-8601, suppressCreated: boolean }`, invoca `webhookClient.undo({ mode: "since", since, userId, scope: "PERSONAL", suppressCreated, triggeredByUserId: userId })`, revalida `/financial/settings` y `/financial/scans`, y retorna `{ success: true, data: { result, rules } }`.
- `rehabilitateLearningRuleAction(input)`: valida `{ ruleId: uuid }`, verifica propiedad (`findPersonalById`), invoca `webhookClient.rehabilitate({ ruleId, triggeredByUserId: userId })`, revalida `/financial/settings` y `/financial/scans`, y retorna `{ success: true, data: { rules } }`.

### 7.2 UI y Experiencia de Usuario (Mobile-First)
- **`src/app/financial/settings/page.tsx`**: añade `getLearningRulesAction()` al `Promise.all` con fallback seguro a `[]` si falla.
- **`SettingsDashboard.tsx`**: actualiza `TabsList` a `grid-cols-5` y añade pestaña **Aprendizajes** (`Sparkles`) renderizando `<LearningRulesManager initialRules={learningRules} />`.
- **`src/presentation/financial/lib/learning-rule-display.ts`**: función pura que traduce `FinancialLearningRule` a metadatos legibles en español:
  - `MERCHANT_ALIAS`: muestra `matchCriteria.raw_sample || patternKey` → `canonical_merchant_name`, chips de categoría, tipo en español (`Gasto`, `Transferencia`, `Ingreso`, etc.), y descripción fija (`default_title`) o progreso (`1/2 confirmaciones` si hay `candidate_title` aún sin activar).
  - `ACCOUNT_MAPPING`: identifica el nivel según `patternKey` (`acct|...` = Nivel 1 máscara + banco, `acct_mask|...` = Corrección de dígitos, `acct_default|...` = Preferencia por defecto del banco) y formatea origen → tarjeta/cuenta destino (`canonical_account_display` + `bank_name` + `card_type`).
- **`src/presentation/financial/components/settings/LearningRulesManager.tsx`**:
  - Encabezado con explicación concisa y botón **Deshacer desde fecha…**.
  - Franja de 3 KPIs compactos: **Reglas activas**, **En confirmación**, **Suprimidas / Inactivas**.
  - Barra de búsqueda y chips de filtro por tipo (`Todos`, `Comercios`, `Cuentas y tarjetas`) y estado (`Todos`, `Activas`, `Pendientes`, `Suprimidas / Desactivadas`).
  - Tarjetas por regla con estado visual claro, versión/usos/confirmaciones y acciones contextuales:
    - En `ACTIVE` / `PENDING_CONFIRMATION`: **Revertir a v{N-1}** (solo si `version > 1`) y **Deshacer** (`suppress`, con `AlertDialog` de confirmación).
    - En `SUPPRESSED` / `DISABLED`: **Rehabilitar**.
  - Modal de **Deshacer desde fecha** (`Dialog` accesible de Radix) con presets rápidos (`Últimas 24 h`, `Últimos 7 días`, `Últimos 30 días`), selector `datetime-local` convertido en el cliente a instante UTC ISO-8601 (`new Date(localValue).toISOString()`, ya que `financial_learning_audit_log.created_at` es `timestamptz`), checkbox `Bloquear reglas nuevas (SUPPRESSED)` activado por defecto y estado de carga deshabilitando doble envío.
  - Estado vacío amigable cuando aún no existen reglas aprendidas o los filtros no devuelven resultados.
  - Toasts (`sonner`) indicando el resultado concreto (incluyendo cuántos escaneos pendientes `DETECTED` se recalcularon).

---

## 8. Seguridad y Manejo de Errores

- **Autorización estricta**: Ninguna acción acepta `userId` desde el cliente; siempre se obtiene mediante `requireUserId()`.
- **Protección contra IDOR y reglas globales**: `undoLearningRuleAction` y `rehabilitateLearningRuleAction` consultan primero `findPersonalById(ruleId, userId)`; si no existe o no pertenece al usuario como `PERSONAL`, rechazan antes de contactar n8n.
- **No-bloqueo garantizado en ingesta**: `ingest` nunca se `await`a en la ruta crítica de respuesta y atrapa cualquier fallo de red/timeout/configuración.
- **Resiliencia en Ajustes**: Si `SUPABASE_SERVICE_ROLE_KEY` o la tabla aún no estuviera disponible en un entorno local, `FinancialSettingsPage` degrada a lista vacía con aviso, sin romper Instituciones, Categorías, Balances ni Periodos.

---

## 9. Estrategia de Testing (TDD con Jest)

1. **`src/lib/validators/__tests__/ai-capture-schemas.test.ts`**: preserva `learning_trace`, tolera valores malformados con `.catch()`, y mantiene `isEmptyExtraction` en `true` si solo viene `learning_trace`.
2. **`src/infrastructure/n8n/__tests__/financial-learning-client.test.ts`**: `ingest` fail-open sin env var / con HTTP 500 / con timeout; `undo` (`rule` y `since`) y `rehabilitate` parsean respuesta y reportan errores claros.
3. **`src/application/services/__tests__/financial-learning-service.test.ts`**:
   - Construcción de payload `financial-scanner` (con `raw_extraction`, `applied_rule_ids`, `origin_stats`, `type` en minúsculas y `source` resuelto desde `bankCardRepo` / `bankAccountRepo` / `bankInstitutionRepo`).
   - Construcción de payload `financial-extractor` (preservando `learning_trace`).
   - Bloqueo de `undoRule` y `rehabilitateRule` si la regla no pertenece al usuario.
4. **`src/presentation/financial/lib/__tests__/learning-rule-display.test.ts`**: formateo de `MERCHANT_ALIAS` (con y sin `default_title`), `ACCOUNT_MAPPING` Nivel 1, `acct_mask` y Nivel 2.
5. **`src/presentation/financial/components/settings/__tests__/LearningRulesManager.test.tsx`**: renderizado, búsqueda, filtros por tipo y estado, visibilidad condicional de "Revertir" (`version > 1`) y "Rehabilitar" (`SUPPRESSED`/`DISABLED`), flujo de confirmación y modal "Deshacer desde fecha".
6. Verificación de regresión completa: `npm test` y `npm run build`.
