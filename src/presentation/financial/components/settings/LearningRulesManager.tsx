"use client";

import { useEffect, useMemo, useState } from "react";
import {
    ArrowRight,
    History,
    Loader2,
    RotateCcw,
    Search,
    Sparkles,
    Undo2,
    X,
} from "lucide-react";
import { toast } from "sonner";
import type { FinancialLearningRule, LearningRuleType } from "@/domain/entities/financial-learning";
import {
    rehabilitateLearningRuleAction,
    undoLearningRuleAction,
    undoLearningSinceAction,
} from "@/app/actions/financial-learning";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyState } from "@/components/ui/empty-state";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
    formatLearningRule,
    normalizeSearchText,
    type LearningRuleDisplay,
} from "@/presentation/financial/lib/learning-rule-display";

type TypeFilter = "ALL" | LearningRuleType;
type StatusFilter = "ALL" | "ACTIVE" | "PENDING_CONFIRMATION" | "INACTIVE";

type PendingAction =
    | { kind: "rule"; ruleId: string; mode: "suppress" | "revert_previous" | "rehabilitate" }
    | { kind: "since" }
    | null;

interface ConfirmDialogTarget {
    rule: FinancialLearningRule;
    display: LearningRuleDisplay;
    action: "suppress" | "revert_previous";
}

interface LearningRulesManagerProps {
    initialRules: FinancialLearningRule[];
}

const STATUS_BADGE_VARIANT: Record<
    LearningRuleDisplay["statusTone"],
    "success" | "warning" | "danger" | "default"
> = {
    active: "success",
    pending: "warning",
    suppressed: "danger",
    disabled: "default",
};

const TYPE_FILTER_OPTIONS: { value: TypeFilter; label: string }[] = [
    { value: "ALL", label: "Todos" },
    { value: "MERCHANT_ALIAS", label: "Comercios" },
    { value: "ACCOUNT_MAPPING", label: "Cuentas y tarjetas" },
];

const STATUS_FILTER_OPTIONS: { value: StatusFilter; label: string }[] = [
    { value: "ALL", label: "Todos los estados" },
    { value: "ACTIVE", label: "Activas" },
    { value: "PENDING_CONFIRMATION", label: "Pendientes" },
    { value: "INACTIVE", label: "Suprimidas / Desactivadas" },
];

const SINCE_PRESETS = [
    { label: "Últimas 24 h", hours: 24 },
    { label: "Últimos 7 días", hours: 24 * 7 },
    { label: "Últimos 30 días", hours: 24 * 30 },
] as const;

function pad2(value: number): string {
    return String(value).padStart(2, "0");
}

function toLocalDateTimeInput(date: Date): string {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function hoursAgoLocal(hours: number): string {
    return toLocalDateTimeInput(new Date(Date.now() - hours * 60 * 60 * 1000));
}

function formatUpdatedAt(iso: string): string {
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return iso;
    return new Intl.DateTimeFormat("es-ES", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    }).format(parsed);
}

function formatUndoSummary(
    prefix: string,
    rulesUpdated: number,
    detectedRecalculated: number,
): string {
    const rulesLabel = rulesUpdated === 1 ? "regla actualizada" : "reglas actualizadas";
    const scansLabel =
        detectedRecalculated === 1 ? "escaneo recalculado" : "escaneos recalculados";
    return `${prefix}. ${rulesUpdated} ${rulesLabel} · ${detectedRecalculated} ${scansLabel}.`;
}

function tagClassName(tag: string): string {
    if (tag.startsWith("Bloqueada")) {
        return "bg-danger-bg text-danger-text border-accent-danger/20";
    }
    if (tag.startsWith("Desactivada por auto-freno")) {
        return "bg-warning-bg text-warning-text border-accent-warning/20";
    }
    return "bg-bg-tertiary/70 text-text-secondary border-border-base";
}

function filterButtonClass(active: boolean): string {
    return cn(
        "rounded-full border px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary focus-visible:ring-offset-1 focus-visible:ring-offset-bg-primary",
        active
            ? "border-accent-primary bg-accent-primary text-white shadow-sm"
            : "border-border-base bg-bg-secondary text-text-secondary hover:bg-bg-hover hover:text-text-primary",
    );
}

/**
 * Gestión de reglas personales de aprendizaje continuo (`MERCHANT_ALIAS` y
 * `ACCOUNT_MAPPING`) creadas desde Escaneos y Captura IA.
 */
export function LearningRulesManager({ initialRules }: LearningRulesManagerProps) {
    const [rules, setRules] = useState<FinancialLearningRule[]>(initialRules);
    const [searchQuery, setSearchQuery] = useState("");
    const [typeFilter, setTypeFilter] = useState<TypeFilter>("ALL");
    const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
    const [pendingAction, setPendingAction] = useState<PendingAction>(null);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [confirmTarget, setConfirmTarget] = useState<ConfirmDialogTarget | null>(null);
    const [sinceDialogOpen, setSinceDialogOpen] = useState(false);
    const [sinceLocal, setSinceLocal] = useState<string>(() => hoursAgoLocal(24));
    const [suppressCreated, setSuppressCreated] = useState(true);
    const [sinceError, setSinceError] = useState<string | null>(null);

    useEffect(() => {
        setRules(initialRules);
    }, [initialRules]);

    const isMutating = pendingAction !== null;

    const kpis = useMemo(() => {
        let active = 0;
        let pending = 0;
        let inactive = 0;
        for (const rule of rules) {
            if (rule.status === "ACTIVE") active += 1;
            else if (rule.status === "PENDING_CONFIRMATION") pending += 1;
            else if (rule.status === "SUPPRESSED" || rule.status === "DISABLED") inactive += 1;
        }
        return { active, pending, inactive };
    }, [rules]);

    const formattedRules = useMemo(
        () => rules.map((rule) => ({ rule, display: formatLearningRule(rule) })),
        [rules],
    );

    const filteredRules = useMemo(() => {
        const needle = normalizeSearchText(searchQuery.trim());
        return formattedRules.filter(({ rule, display }) => {
            if (typeFilter !== "ALL" && rule.ruleType !== typeFilter) return false;
            if (statusFilter === "ACTIVE" && rule.status !== "ACTIVE") return false;
            if (statusFilter === "PENDING_CONFIRMATION" && rule.status !== "PENDING_CONFIRMATION") {
                return false;
            }
            if (
                statusFilter === "INACTIVE" &&
                rule.status !== "SUPPRESSED" &&
                rule.status !== "DISABLED"
            ) {
                return false;
            }
            if (needle && !display.searchableText.includes(needle)) return false;
            return true;
        });
    }, [formattedRules, searchQuery, typeFilter, statusFilter]);

    const clearFilters = () => {
        setSearchQuery("");
        setTypeFilter("ALL");
        setStatusFilter("ALL");
    };

    const openSinceDialog = () => {
        setSinceLocal(hoursAgoLocal(24));
        setSuppressCreated(true);
        setSinceError(null);
        setSinceDialogOpen(true);
    };

    const openConfirmDialog = (target: ConfirmDialogTarget) => {
        setConfirmTarget(target);
        setConfirmOpen(true);
    };

    const handleConfirmRuleUndo = async () => {
        if (!confirmTarget || isMutating) return;
        const { rule, action } = confirmTarget;
        setConfirmOpen(false);
        setPendingAction({ kind: "rule", ruleId: rule.id, mode: action });

        try {
            const res = await undoLearningRuleAction({ ruleId: rule.id, action });
            if (!res.success) {
                toast.error(res.error);
                return;
            }
            setRules(res.data.rules);
            const prefix = action === "suppress" ? "Regla suprimida" : "Regla revertida";
            toast.success(
                formatUndoSummary(
                    prefix,
                    res.data.result.rulesUpdated,
                    res.data.result.detectedRecalculated,
                ),
            );
        } catch (error) {
            toast.error(
                error instanceof Error
                    ? error.message
                    : "No se pudo deshacer la regla de aprendizaje.",
            );
        } finally {
            setPendingAction(null);
        }
    };

    const handleRehabilitate = async (ruleId: string) => {
        if (isMutating) return;
        setPendingAction({ kind: "rule", ruleId, mode: "rehabilitate" });

        try {
            const res = await rehabilitateLearningRuleAction({ ruleId });
            if (!res.success) {
                toast.error(res.error);
                return;
            }
            setRules(res.data.rules);
            toast.success("Regla rehabilitada correctamente.");
        } catch (error) {
            toast.error(
                error instanceof Error
                    ? error.message
                    : "No se pudo rehabilitar la regla de aprendizaje.",
            );
        } finally {
            setPendingAction(null);
        }
    };

    const handleUndoSinceSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (isMutating) return;

        const parsedDate = new Date(sinceLocal);
        if (!sinceLocal.trim() || Number.isNaN(parsedDate.getTime())) {
            setSinceError("Selecciona una fecha y hora válidas.");
            return;
        }

        setSinceError(null);
        setPendingAction({ kind: "since" });

        try {
            const res = await undoLearningSinceAction({
                since: parsedDate.toISOString(),
                suppressCreated,
            });
            if (!res.success) {
                toast.error(res.error);
                return;
            }
            setRules(res.data.rules);
            setSinceDialogOpen(false);
            toast.success(
                formatUndoSummary(
                    "Aprendizajes revertidos",
                    res.data.result.rulesUpdated,
                    res.data.result.detectedRecalculated,
                ),
            );
        } catch (error) {
            toast.error(
                error instanceof Error
                    ? error.message
                    : "No se pudieron revertir los aprendizajes.",
            );
        } finally {
            setPendingAction(null);
        }
    };

    return (
        <div className="space-y-6">
            <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1">
                    <h2 className="text-lg font-semibold tracking-tight text-text-primary">
                        Aprendizajes del escáner y captura IA
                    </h2>
                    <p className="text-xs sm:text-sm text-text-secondary max-w-2xl leading-relaxed">
                        Reglas personales aprendidas de tus confirmaciones en Escaneos y Captura IA.
                        Al deshacer una regla se bloquea su reaprendizaje automático y se recalculan
                        los escaneos pendientes.
                    </p>
                </div>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={openSinceDialog}
                    disabled={isMutating}
                    className="w-full sm:w-auto shrink-0 gap-2"
                >
                    <History className="h-4 w-4" aria-hidden="true" />
                    Deshacer desde fecha…
                </Button>
            </header>

            <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                <div
                    data-testid="kpi-active"
                    className="rounded-xl border border-border-base bg-bg-secondary p-3 sm:p-4 shadow-sm"
                >
                    <p className="text-[11px] sm:text-xs font-medium text-text-secondary">
                        Reglas activas
                    </p>
                    <p className="mt-1 text-xl sm:text-2xl font-bold tabular-nums text-success-text">
                        {kpis.active}
                    </p>
                </div>
                <div
                    data-testid="kpi-pending"
                    className="rounded-xl border border-border-base bg-bg-secondary p-3 sm:p-4 shadow-sm"
                >
                    <p className="text-[11px] sm:text-xs font-medium text-text-secondary">
                        En confirmación
                    </p>
                    <p className="mt-1 text-xl sm:text-2xl font-bold tabular-nums text-warning-text">
                        {kpis.pending}
                    </p>
                </div>
                <div
                    data-testid="kpi-inactive"
                    className="rounded-xl border border-border-base bg-bg-secondary p-3 sm:p-4 shadow-sm"
                >
                    <p className="text-[11px] sm:text-xs font-medium text-text-secondary">
                        Suprimidas / Inactivas
                    </p>
                    <p className="mt-1 text-xl sm:text-2xl font-bold tabular-nums text-text-primary">
                        {kpis.inactive}
                    </p>
                </div>
            </div>

            {rules.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border-strong bg-bg-secondary/40">
                    <EmptyState
                        icon={Sparkles}
                        title="Aún no tienes aprendizajes guardados"
                        description="Las reglas aparecerán automáticamente a medida que confirmes escaneos de correo o capturas asistidas por IA."
                    />
                </div>
            ) : (
                <>
                    <div className="space-y-3 rounded-xl border border-border-base bg-bg-secondary/60 p-3 sm:p-4">
                        <div className="relative">
                            <Search
                                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-tertiary"
                                aria-hidden="true"
                            />
                            <Input
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Buscar comercio, banco, máscara o categoría…"
                                aria-label="Buscar aprendizajes"
                                className="pl-9 pr-9 h-9 bg-bg-primary"
                            />
                            {searchQuery && (
                                <button
                                    type="button"
                                    onClick={() => setSearchQuery("")}
                                    aria-label="Limpiar búsqueda"
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-text-tertiary hover:text-text-primary"
                                >
                                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                            )}
                        </div>

                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                            <div
                                className="flex flex-wrap items-center gap-1.5"
                                role="group"
                                aria-label="Filtrar por tipo de regla"
                            >
                                {TYPE_FILTER_OPTIONS.map((option) => (
                                    <button
                                        key={option.value}
                                        type="button"
                                        aria-pressed={typeFilter === option.value}
                                        onClick={() => setTypeFilter(option.value)}
                                        className={filterButtonClass(typeFilter === option.value)}
                                    >
                                        {option.label}
                                    </button>
                                ))}
                            </div>

                            <div
                                className="flex flex-wrap items-center gap-1.5"
                                role="group"
                                aria-label="Filtrar por estado de regla"
                            >
                                {STATUS_FILTER_OPTIONS.map((option) => (
                                    <button
                                        key={option.value}
                                        type="button"
                                        aria-pressed={statusFilter === option.value}
                                        onClick={() => setStatusFilter(option.value)}
                                        className={filterButtonClass(statusFilter === option.value)}
                                    >
                                        {option.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    {filteredRules.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-border-strong bg-bg-secondary/40">
                            <EmptyState
                                icon={Search}
                                title="No hay reglas que coincidan"
                                description="Prueba cambiando el texto de búsqueda o quitando alguno de los filtros activos."
                                action={
                                    <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                                        Limpiar filtros
                                    </Button>
                                }
                            />
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {filteredRules.map(({ rule, display }) => {
                                const isActiveOrPending =
                                    rule.status === "ACTIVE" ||
                                    rule.status === "PENDING_CONFIRMATION";
                                const isRuleBusy =
                                    pendingAction?.kind === "rule" &&
                                    pendingAction.ruleId === rule.id;
                                const isReverting =
                                    isRuleBusy && pendingAction.mode === "revert_previous";
                                const isSuppressing =
                                    isRuleBusy && pendingAction.mode === "suppress";
                                const isRehabilitating =
                                    isRuleBusy && pendingAction.mode === "rehabilitate";

                                const hitsLabel =
                                    rule.hitCount === 1 ? "aplicación" : "aplicaciones";
                                const confirmationsLabel =
                                    rule.confirmationCount === 1
                                        ? "confirmación"
                                        : "confirmaciones";

                                return (
                                    <article
                                        key={rule.id}
                                        className="flex flex-col gap-3 rounded-xl border border-border-base bg-bg-secondary p-4 shadow-sm transition-colors hover:border-border-strong"
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <Badge variant="outline">{display.typeLabel}</Badge>
                                                <Badge variant={STATUS_BADGE_VARIANT[display.statusTone]}>
                                                    {display.statusLabel}
                                                </Badge>
                                            </div>
                                            <time
                                                dateTime={rule.updatedAt}
                                                suppressHydrationWarning
                                                className="text-[11px] text-text-tertiary tabular-nums"
                                            >
                                                {formatUpdatedAt(rule.updatedAt)}
                                            </time>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="max-w-full break-all rounded-md border border-border-base bg-bg-tertiary px-2 py-0.5 font-mono text-xs text-text-secondary">
                                                {display.rawLabel}
                                            </span>
                                            <ArrowRight
                                                className="h-3.5 w-3.5 shrink-0 text-text-tertiary"
                                                aria-hidden="true"
                                            />
                                            <span className="text-sm sm:text-base font-semibold text-text-primary">
                                                {display.resolvedTitle}
                                            </span>
                                        </div>

                                        {display.tags.length > 0 && (
                                            <div className="flex flex-wrap gap-1.5">
                                                {display.tags.map((tag) => (
                                                    <span
                                                        key={tag}
                                                        className={cn(
                                                            "inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium",
                                                            tagClassName(tag),
                                                        )}
                                                    >
                                                        {tag}
                                                    </span>
                                                ))}
                                            </div>
                                        )}

                                        <div className="flex flex-col gap-3 border-t border-border-base/70 pt-3 sm:flex-row sm:items-center sm:justify-between">
                                            <p className="text-xs text-text-tertiary tabular-nums">
                                                Versión v{rule.version} · {rule.hitCount} {hitsLabel} ·{" "}
                                                {rule.confirmationCount} {confirmationsLabel}
                                            </p>

                                            <div className="flex flex-wrap items-center gap-2">
                                                {isActiveOrPending ? (
                                                    <>
                                                        {rule.version > 1 && (
                                                            <Button
                                                                type="button"
                                                                variant="outline"
                                                                size="xs"
                                                                disabled={isMutating}
                                                                onClick={() =>
                                                                    openConfirmDialog({
                                                                        rule,
                                                                        display,
                                                                        action: "revert_previous",
                                                                    })
                                                                }
                                                            >
                                                                {isReverting ? (
                                                                    <Loader2
                                                                        className="h-3 w-3 animate-spin"
                                                                        aria-hidden="true"
                                                                    />
                                                                ) : (
                                                                    <Undo2
                                                                        className="h-3 w-3"
                                                                        aria-hidden="true"
                                                                    />
                                                                )}
                                                                Revertir a v{rule.version - 1}
                                                            </Button>
                                                        )}
                                                        <Button
                                                            type="button"
                                                            variant="outline"
                                                            size="xs"
                                                            disabled={isMutating}
                                                            onClick={() =>
                                                                openConfirmDialog({
                                                                    rule,
                                                                    display,
                                                                    action: "suppress",
                                                                })
                                                            }
                                                            className="border-accent-danger/30 text-danger-text hover:bg-danger-bg hover:text-danger-text"
                                                        >
                                                            {isSuppressing ? (
                                                                <Loader2
                                                                    className="h-3 w-3 animate-spin"
                                                                    aria-hidden="true"
                                                                />
                                                            ) : (
                                                                <RotateCcw
                                                                    className="h-3 w-3"
                                                                    aria-hidden="true"
                                                                />
                                                            )}
                                                            Deshacer
                                                        </Button>
                                                    </>
                                                ) : (
                                                    <Button
                                                        type="button"
                                                        variant="outline"
                                                        size="xs"
                                                        disabled={isMutating}
                                                        onClick={() => handleRehabilitate(rule.id)}
                                                        className="border-accent-success/30 text-success-text hover:bg-success-bg hover:text-success-text"
                                                    >
                                                        {isRehabilitating ? (
                                                            <Loader2
                                                                className="h-3 w-3 animate-spin"
                                                                aria-hidden="true"
                                                            />
                                                        ) : (
                                                            <Sparkles
                                                                className="h-3 w-3"
                                                                aria-hidden="true"
                                                            />
                                                        )}
                                                        Rehabilitar
                                                    </Button>
                                                )}
                                            </div>
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    )}
                </>
            )}

            <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
                <AlertDialogContent className="bg-bg-secondary border-border-base text-text-primary">
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {confirmTarget?.action === "revert_previous"
                                ? `¿Revertir «${confirmTarget.display.resolvedTitle}» a v${confirmTarget.rule.version - 1}?`
                                : `¿Deshacer «${confirmTarget?.display.resolvedTitle ?? ""}»?`}
                        </AlertDialogTitle>
                        <AlertDialogDescription className="text-text-secondary leading-relaxed">
                            {confirmTarget?.action === "revert_previous"
                                ? "La regla volverá a su configuración anterior y se recalcularán los escaneos pendientes que la usaron."
                                : "La regla quedará marcada como SUPPRESSED para bloquear que vuelva a aprenderse sola, y se recalcularán los escaneos pendientes afectados."}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={handleConfirmRuleUndo}
                            className={
                                confirmTarget?.action === "suppress"
                                    ? "bg-accent-danger text-white hover:bg-accent-danger/90"
                                    : undefined
                            }
                        >
                            {confirmTarget?.action === "revert_previous"
                                ? "Confirmar reversión"
                                : "Suprimir regla"}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <Dialog
                open={sinceDialogOpen}
                onOpenChange={(open) => {
                    if (pendingAction?.kind === "since") return;
                    setSinceDialogOpen(open);
                }}
            >
                <DialogContent className="bg-bg-secondary border-border-base text-text-primary">
                    <DialogHeader>
                        <DialogTitle>Deshacer aprendizajes desde fecha</DialogTitle>
                        <DialogDescription className="text-text-secondary">
                            Revierte los cambios registrados desde el momento elegido y recalcula
                            los escaneos pendientes afectados.
                        </DialogDescription>
                    </DialogHeader>

                    <form onSubmit={handleUndoSinceSubmit} className="space-y-4">
                        <div className="space-y-2">
                            <p className="text-xs font-medium text-text-secondary">
                                Atajos rápidos
                            </p>
                            <div className="flex flex-wrap gap-2">
                                {SINCE_PRESETS.map((preset) => (
                                    <Button
                                        key={preset.hours}
                                        type="button"
                                        variant="outline"
                                        size="xs"
                                        disabled={isMutating}
                                        onClick={() => {
                                            setSinceLocal(hoursAgoLocal(preset.hours));
                                            setSinceError(null);
                                        }}
                                    >
                                        {preset.label}
                                    </Button>
                                ))}
                            </div>
                        </div>

                        <div className="space-y-1.5">
                            <Label htmlFor="undo-since-input" className="text-text-primary">
                                Deshacer cambios desde
                            </Label>
                            <Input
                                id="undo-since-input"
                                type="datetime-local"
                                value={sinceLocal}
                                disabled={isMutating}
                                onChange={(e) => {
                                    setSinceLocal(e.target.value);
                                    setSinceError(null);
                                }}
                                className="bg-bg-primary"
                            />
                            {sinceError && (
                                <p className="text-xs text-danger-text" role="alert">
                                    {sinceError}
                                </p>
                            )}
                        </div>

                        <div className="flex items-start gap-3 rounded-lg border border-border-base bg-bg-tertiary/40 p-3">
                            <Checkbox
                                id="suppress-created-checkbox"
                                checked={suppressCreated}
                                disabled={isMutating}
                                onCheckedChange={(checked) => setSuppressCreated(checked === true)}
                                className="mt-0.5 border-border-strong"
                            />
                            <Label
                                htmlFor="suppress-created-checkbox"
                                className="text-xs sm:text-sm font-normal leading-snug text-text-secondary cursor-pointer"
                            >
                                Bloquear reglas nuevas creadas en ese periodo (SUPPRESSED) para
                                evitar que vuelvan a aprenderse solas.
                            </Label>
                        </div>

                        <DialogFooter>
                            <Button
                                type="button"
                                variant="outline"
                                disabled={isMutating}
                                onClick={() => setSinceDialogOpen(false)}
                            >
                                Cancelar
                            </Button>
                            <Button type="submit" variant="destructive" disabled={isMutating}>
                                {pendingAction?.kind === "since" && (
                                    <Loader2
                                        className="h-4 w-4 animate-spin"
                                        aria-hidden="true"
                                    />
                                )}
                                Deshacer aprendizajes
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </div>
    );
}
