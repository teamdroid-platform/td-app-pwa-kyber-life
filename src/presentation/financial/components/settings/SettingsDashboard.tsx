"use client";

import { useMemo } from "react";
import { FinancialInstitution, FinancialInstitutionType, FinancialCategory } from "@/domain/entities/financial";
import type { BankInstitution } from "@/domain/entities/bank";
import type { BankAccountWithBalance, BankCardWithDebt } from "@/application/services/bank-service";
import type { BalanceMode, BalanceScopeRule } from "@/domain/entities/balance";
import type { FinancialLearningRule } from "@/domain/entities/financial-learning";
import { accountLabel, cardLabel } from "@/lib/bank-identity-label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { InstitutionManager } from "./InstitutionManager";
import { CategoryManager } from "./CategoryManager";
import { BalanceScopeManager } from "./BalanceScopeManager";
import { LearningRulesManager } from "./LearningRulesManager";
import { Building2, Tags, Scale, CalendarRange, Sparkles } from "lucide-react";
import { PeriodSettingsManager } from "@/presentation/components/period/PeriodSettingsManager";

interface SettingsDashboardProps {
    initialInstitutions: FinancialInstitution[];
    institutionTypes: FinancialInstitutionType[];
    initialCategories: FinancialCategory[];
    balanceDefaultMode: BalanceMode;
    balanceShowRunningBalance: boolean;
    balanceRules: BalanceScopeRule[];
    bankInstitutions: BankInstitution[];
    bankAccounts: BankAccountWithBalance[];
    bankCards: BankCardWithDebt[];
    financialCycleStartDay: number;
    initialLearningRules?: FinancialLearningRule[];
}

const EMPTY_LEARNING_RULES: FinancialLearningRule[] = [];

/**
 * Aquí "institución" significa **comercio**: tienda, restaurante, servicio.
 * Las cuentas y tarjetas viven en el módulo Bancos, bajo el emisor que
 * realmente las emite.
 */
export function SettingsDashboard({
    initialInstitutions,
    institutionTypes,
    initialCategories,
    balanceDefaultMode,
    balanceShowRunningBalance,
    balanceRules,
    bankInstitutions,
    bankAccounts,
    bankCards,
    financialCycleStartDay,
    initialLearningRules = EMPTY_LEARNING_RULES,
}: SettingsDashboardProps) {
    // Las etiquetas de cuenta/tarjeta se calculan al mostrar, no se guardan:
    // mismo criterio que el resto del módulo Bancos (ver bank-identity-label.ts).
    const scopeInstitutions = useMemo(
        () => bankInstitutions.map(i => ({ id: i.id, name: i.name })),
        [bankInstitutions],
    );
    const scopeAccounts = useMemo(
        () => bankAccounts.map(a => ({ id: a.id, institutionId: a.institutionId ?? null, label: accountLabel(a) })),
        [bankAccounts],
    );
    const scopeCards = useMemo(
        () => bankCards.map(c => ({ id: c.id, institutionId: c.institutionId ?? null, label: cardLabel(c) })),
        [bankCards],
    );

    return (
        <Tabs defaultValue="institutions" className="w-full">
            <TabsList className="grid w-full grid-cols-5 mb-8 bg-muted/50 p-1 rounded-xl">
                <TabsTrigger value="institutions" aria-label="Instituciones" title="Instituciones" className="flex min-w-0 items-center gap-2 rounded-lg data-[state=active]:bg-background data-[state=active]:shadow-sm px-2 md:px-3 py-2">
                    <Building2 className="w-4 h-4" />
                    <span className="hidden md:inline font-medium">Instituciones</span>
                </TabsTrigger>
                <TabsTrigger value="categories" aria-label="Categorías" title="Categorías" className="flex min-w-0 items-center gap-2 rounded-lg data-[state=active]:bg-background data-[state=active]:shadow-sm px-2 md:px-3 py-2">
                    <Tags className="w-4 h-4" />
                    <span className="hidden md:inline font-medium">Categorías</span>
                </TabsTrigger>
                <TabsTrigger value="balances" aria-label="Balances" title="Balances" className="flex min-w-0 items-center gap-2 rounded-lg data-[state=active]:bg-background data-[state=active]:shadow-sm px-2 md:px-3 py-2">
                    <Scale className="w-4 h-4" />
                    <span className="hidden md:inline font-medium">Balances</span>
                </TabsTrigger>
                <TabsTrigger value="periods" aria-label="Periodos" title="Periodos" className="flex min-w-0 items-center gap-2 rounded-lg data-[state=active]:bg-background data-[state=active]:shadow-sm px-2 md:px-3 py-2">
                    <CalendarRange className="w-4 h-4" />
                    <span className="hidden md:inline font-medium">Periodos</span>
                </TabsTrigger>
                <TabsTrigger value="learning" aria-label="Aprendizajes" title="Aprendizajes" className="flex min-w-0 items-center gap-2 rounded-lg data-[state=active]:bg-background data-[state=active]:shadow-sm px-2 md:px-3 py-2">
                    <Sparkles className="w-4 h-4" />
                    <span className="hidden md:inline font-medium">Aprendizajes</span>
                </TabsTrigger>
            </TabsList>
            <TabsContent value="institutions" className="mt-0">
                <InstitutionManager initialData={initialInstitutions} institutionTypes={institutionTypes} />
            </TabsContent>
            <TabsContent value="categories" className="mt-0">
                <CategoryManager initialData={initialCategories} />
            </TabsContent>
            <TabsContent value="balances" className="mt-0">
                <BalanceScopeManager
                    defaultMode={balanceDefaultMode}
                    showRunningBalance={balanceShowRunningBalance}
                    initialRules={balanceRules}
                    institutions={scopeInstitutions}
                    accounts={scopeAccounts}
                    cards={scopeCards}
                />
            </TabsContent>
            <TabsContent value="periods" className="mt-0">
                <PeriodSettingsManager scope="FINANCIAL" cycleStartDay={financialCycleStartDay} />
            </TabsContent>
            <TabsContent value="learning" className="mt-0">
                <LearningRulesManager initialRules={initialLearningRules} />
            </TabsContent>
        </Tabs>
    );
}
