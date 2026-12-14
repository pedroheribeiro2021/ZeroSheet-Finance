import { describe, it, expect } from 'vitest';
import { budgetForWeekDiff } from '@/core/engine/weekly';

/**
 * Cenário real que motivou a função: semana 2 congelou R$ 507,55 no dia em
 * que começou; dias depois, o saldo do mês caiu e o orçamento recalculado é
 * R$ 430,28. Gasto na semana: R$ 304,07.
 */
describe('budgetForWeekDiff', () => {
  it('semana em curso usa o recalculado, não o congelado — a armadilha que motivou a mudança', () => {
    // sem gasto informado, é o recalculado puro
    const budget = budgetForWeekDiff(2, 2, 507.55, 430.28);

    expect(budget).toBe(430.28);
    // o congelado dava uma folga que já não existia mais
    expect(507.55 - 304.07).toBeCloseTo(203.48, 2);
  });

  it('semana em curso não desconta o gasto da semana duas vezes (caso real dez/2026)', () => {
    // C6 fecha dia 4; semana 2 = 11–17/12; 4 semanas restantes.
    // Congelado 548,26 (saldo 2.193,04 em 11/12). Em 14/12 a fatura foi de
    // 570,92 a 1.290,46, o saldo caiu para 1.723,48 → recalculado 430,87.
    // Gasto livre da semana: 459,55. Antes a tela mostrava 430,87 − 459,55
    // = −28,68: o gasto já tinha baixado o saldo e era subtraído de novo.
    const spent = 459.55;
    const budget = budgetForWeekDiff(2, 2, 548.26, 430.87, spent, 4);

    expect(budget).toBeCloseTo(545.76, 2); // 430,87 + 459,55 ÷ 4
    expect(budget - spent).toBeCloseTo(86.21, 2);
  });

  it('gasto da semana só volta pro saldo na semana em curso', () => {
    expect(budgetForWeekDiff(1, 2, 600, 430.28, 459.55, 4)).toBe(600);
    expect(budgetForWeekDiff(3, 2, null, 430.28, 459.55, 4)).toBe(430.28);
  });

  it('gasto negativo (estorno maior que compras) não infla o orçamento', () => {
    expect(budgetForWeekDiff(2, 2, 500, 430.28, -50, 4)).toBe(430.28);
  });

  it('semana já fechada usa o congelado — veredito não muda com fatura de dias depois', () => {
    expect(budgetForWeekDiff(1, 2, 600, 430.28)).toBe(600);
  });

  it('sem congelamento ainda (semana nunca foi a atual), cai no recalculado', () => {
    expect(budgetForWeekDiff(3, 2, null, 430.28)).toBe(430.28);
  });

  it('sem semana atual definida (fora do ciclo vigente — mês passado/futuro), usa o congelado ou o recalculado como fallback', () => {
    expect(budgetForWeekDiff(1, null, 600, 430.28)).toBe(600);
    expect(budgetForWeekDiff(1, null, null, 430.28)).toBe(430.28);
  });
});
