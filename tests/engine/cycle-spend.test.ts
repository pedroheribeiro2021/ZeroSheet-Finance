import { describe, it, expect } from 'vitest';
import {
  calculateCycleSpend,
  clampProvisionSpend,
  occurrenceInCycle,
  weekIndexFromCycleStart,
  CycleCharge,
} from '@/core/engine/cycleSpend';

/** Ciclo real do C6 (fecha dia 4): 04/08–03/09, 31 dias, 5 semanas. */
const cicloAgosto = { start: new Date(2026, 7, 4), end: new Date(2026, 8, 3) };

describe('weekIndexFromCycleStart', () => {
  it('numera as semanas a partir do início do ciclo', () => {
    expect(
      weekIndexFromCycleStart(new Date(2026, 7, 4), cicloAgosto.start, 5),
    ).toBe(1);
    expect(
      weekIndexFromCycleStart(new Date(2026, 7, 10), cicloAgosto.start, 5),
    ).toBe(1);
    expect(
      weekIndexFromCycleStart(new Date(2026, 7, 11), cicloAgosto.start, 5),
    ).toBe(2);
    expect(
      weekIndexFromCycleStart(new Date(2026, 8, 3), cicloAgosto.start, 5),
    ).toBe(5);
  });

  it('data anterior à virada é grampeada na semana 1', () => {
    // A fatura nova ja tinha as parcelas em 03/08, vespera do fechamento
    // nominal. A leitura pertence a este ciclo, so chegou um pouco antes.
    expect(
      weekIndexFromCycleStart(new Date(2026, 7, 3), cicloAgosto.start, 5),
    ).toBe(1);
    expect(
      weekIndexFromCycleStart(new Date(2026, 6, 20), cicloAgosto.start, 5),
    ).toBe(1);
  });

  it('nunca passa do total de semanas', () => {
    expect(
      weekIndexFromCycleStart(new Date(2026, 8, 30), cicloAgosto.start, 5),
    ).toBe(5);
  });
});

describe('occurrenceInCycle', () => {
  it('resolve o dia da assinatura dentro do ciclo, atravessando o mês', () => {
    expect(occurrenceInCycle(16, cicloAgosto)).toEqual(new Date(2026, 7, 16));
    expect(occurrenceInCycle(4, cicloAgosto)).toEqual(new Date(2026, 7, 4));
    // dia 2 no ciclo 04/08–03/09 é 02/09 — 02/08 caiu no ciclo anterior
    expect(occurrenceInCycle(2, cicloAgosto)).toEqual(new Date(2026, 8, 2));
  });

  it('clampa dia 31 ao fim do mês', () => {
    const ciclo = { start: new Date(2026, 0, 4), end: new Date(2026, 1, 3) };
    expect(occurrenceInCycle(31, ciclo)).toEqual(new Date(2026, 0, 31));
  });
});

/**
 * Cenário real de agosto/2026, os números que estavam na tela do usuário:
 * a fatura nova ja nasceu com R$ 791,99 de parcelas e assinaturas, e em 06/08
 * estava em R$ 914,65. O app mostrava "Gasto R$ 0,00".
 */
describe('contrato — ciclo 04/08–03/09 do C6', () => {
  const readings = [
    { amount: 791.99, read_at: '2026-08-03T19:52:58Z' }, // vespera da virada
    { amount: 914.65, read_at: '2026-08-06T18:00:17Z' },
  ];

  const charges: CycleCharge[] = [
    { label: 'Samsung compras', amount: 703.2, kind: 'installment' },
    { label: 'Presente carlos e mariana', amount: 75.29, kind: 'installment' },
    { label: 'Smart Nutri', amount: 13.52, kind: 'subscription', day: 4 },
    { label: 'Amazon prime', amount: 19.9, kind: 'subscription', day: 5 },
    { label: 'Claude', amount: 110, kind: 'subscription', day: 16 },
    { label: 'TotalPass', amount: 119.9, kind: 'subscription', day: 21 },
  ];

  const result = calculateCycleSpend({
    cycle: cicloAgosto,
    totalWeeks: 5,
    readings,
    charges,
    startsAtZero: true,
  });

  const semana1 = result.weeks[0];

  it('a leitura da vespera entra no ciclo, na semana 1', () => {
    expect(semana1.hasReading).toBe(true);
    expect(
      result.weeks.filter((w) => w.hasReading).map((w) => w.weekIndex),
    ).toEqual([1]);
  });

  it('o ciclo nasceu zerado: a fatura subiu os R$ 914,65 inteiros', () => {
    expect(result.baseline).toBe(0);
    expect(semana1.invoiceDelta).toBe(914.65);
    expect(result.totalDelta).toBe(914.65);
  });

  it('desconta parcelas e as assinaturas que ja renovaram — nao as futuras', () => {
    // Samsung 703,20 + Presente 75,29 (ambas na virada) + Smart Nutri 13,52
    // (dia 4) + Amazon 19,90 (dia 5) = 811,91.
    // Claude (dia 16) e TotalPass (dia 21) ainda nao cairam em 06/08.
    expect(semana1.appliedCharges).toBe(811.91);
  });

  it('sobra R$ 102,74 de gasto livre — nao R$ 0,00', () => {
    expect(semana1.spent).toBe(102.74);
  });

  it('nada foi truncado, entao nenhum aviso', () => {
    expect(result.totalUnapplied).toBe(0);
  });

  it('a parcela de dia 20 e descontada na semana 1, nao na semana 3', () => {
    // Presente carlos e mariana tem billing_day 20 cadastrado, mas apareceu na
    // fatura em 03/08. Se fosse posicionada pelo dia, o gasto livre da semana 1
    // ficaria R$ 75,29 maior do que a realidade.
    const semDesconto = calculateCycleSpend({
      cycle: cicloAgosto,
      totalWeeks: 5,
      readings,
      charges: charges.map((c) =>
        c.label === 'Presente carlos e mariana'
          ? { ...c, kind: 'subscription' as const, day: 20 }
          : c,
      ),
      startsAtZero: true,
    });

    expect(semDesconto.weeks[0].spent).toBe(178.03);
    expect(semDesconto.weeks[0].spent - semana1.spent).toBeCloseTo(75.29, 2);
  });
});

describe('invariante do ciclo', () => {
  /**
   * A garantia que impede dinheiro de sumir do acompanhamento sem ninguem
   * perceber: tudo que a fatura subiu tem que estar classificado como gasto
   * livre ou como cobranca conhecida descontada. Se essa igualdade quebrar,
   * algum valor evaporou no caminho.
   */
  const cenarios = [
    {
      nome: 'ciclo zerado com parcelas e assinaturas',
      readings: [
        { amount: 791.99, read_at: '2026-08-03T19:52:00Z' },
        { amount: 914.65, read_at: '2026-08-06T18:00:00Z' },
        { amount: 1500.4, read_at: '2026-08-19T10:00:00Z' },
        { amount: 2100.0, read_at: '2026-08-28T10:00:00Z' },
      ],
      charges: [
        { label: 'p1', amount: 703.2, kind: 'installment' as const },
        { label: 'a1', amount: 110, kind: 'subscription' as const, day: 16 },
        { label: 'a2', amount: 119.9, kind: 'subscription' as const, day: 21 },
      ],
      startsAtZero: true,
    },
    {
      nome: 'primeira leitura da vida do cartao (com linha de base)',
      readings: [
        { amount: 500, read_at: '2026-08-06T10:00:00Z' },
        { amount: 900, read_at: '2026-08-20T10:00:00Z' },
      ],
      charges: [
        { label: 'a1', amount: 110, kind: 'subscription' as const, day: 16 },
      ],
      startsAtZero: false,
    },
    {
      nome: 'sem leitura nenhuma',
      readings: [],
      charges: [{ label: 'p1', amount: 703.2, kind: 'installment' as const }],
      startsAtZero: true,
    },
    {
      nome: 'cobranca maior que o quanto a fatura subiu',
      readings: [
        { amount: 50, read_at: '2026-08-05T10:00:00Z' },
        { amount: 60, read_at: '2026-08-06T10:00:00Z' },
      ],
      charges: [{ label: 'p1', amount: 703.2, kind: 'installment' as const }],
      startsAtZero: true,
    },
  ];

  for (const cenario of cenarios) {
    it(`${cenario.nome}: gasto livre + descontos = quanto a fatura subiu`, () => {
      const r = calculateCycleSpend({
        cycle: cicloAgosto,
        totalWeeks: 5,
        readings: cenario.readings,
        charges: cenario.charges,
        startsAtZero: cenario.startsAtZero,
      });

      expect(r.totalSpent + r.totalApplied).toBeCloseTo(r.totalDelta, 2);

      for (const w of r.weeks) {
        expect(w.spent + w.appliedCharges).toBeCloseTo(w.invoiceDelta, 2);
        expect(w.spent).toBeGreaterThanOrEqual(0);
        expect(w.appliedCharges).toBeLessThanOrEqual(w.invoiceDelta);
      }
    });

    it(`${cenario.nome}: o que a fatura subiu bate com a ultima leitura`, () => {
      const r = calculateCycleSpend({
        cycle: cicloAgosto,
        totalWeeks: 5,
        readings: cenario.readings,
        charges: cenario.charges,
        startsAtZero: cenario.startsAtZero,
      });

      expect(r.totalDelta).toBeCloseTo(r.invoiceTotal - r.baseline, 2);
    });
  }
});

describe('trava contra mascarar gasto', () => {
  it('desconto nao passa do delta e o excedente vira aviso', () => {
    const r = calculateCycleSpend({
      cycle: cicloAgosto,
      totalWeeks: 5,
      readings: [{ amount: 100, read_at: '2026-08-06T10:00:00Z' }],
      charges: [{ label: 'parcela gorda', amount: 703.2, kind: 'installment' }],
      startsAtZero: true,
    });

    expect(r.weeks[0].invoiceDelta).toBe(100);
    expect(r.weeks[0].appliedCharges).toBe(100);
    expect(r.weeks[0].spent).toBe(0);
    // sem isso o R$ 0,00 seria indistinguivel de "nao gastei nada"
    expect(r.weeks[0].unappliedCharges).toBe(603.2);
    expect(r.totalUnapplied).toBe(603.2);
  });

  it('gasto livre nunca fica negativo', () => {
    const r = calculateCycleSpend({
      cycle: cicloAgosto,
      totalWeeks: 5,
      readings: [{ amount: 10, read_at: '2026-08-06T10:00:00Z' }],
      charges: [{ label: 'p', amount: 5000, kind: 'installment' }],
      startsAtZero: true,
    });

    expect(r.weeks.every((w) => w.spent >= 0)).toBe(true);
  });
});

describe('clampProvisionSpend', () => {
  it('desconta a compra real até o teto planejado da categoria', () => {
    const charges = clampProvisionSpend(
      [{ category: 'gasolina', amount: 239.35, date: new Date(2026, 8, 15) }],
      new Map([['gasolina', 350]]),
    );

    expect(charges).toEqual([
      {
        label: 'gasolina',
        amount: 239.35,
        kind: 'provision',
        date: new Date(2026, 8, 15),
      },
    ]);
  });

  it('estouro da provisão não é clampado — sobra como gasto livre', () => {
    // Duas compras de gasolina no mês (60 + 70), mas só R$ 100 foram
    // planejados. Em ordem cronológica, a primeira consome 60 do teto,
    // sobrando 40 para a segunda — os R$ 30 que excedem continuam de fora.
    const charges = clampProvisionSpend(
      [
        { category: 'gasolina', amount: 70, date: new Date(2026, 8, 20) },
        { category: 'gasolina', amount: 60, date: new Date(2026, 8, 10) },
      ],
      new Map([['gasolina', 100]]),
    );

    expect(charges).toEqual([
      {
        label: 'gasolina',
        amount: 60,
        kind: 'provision',
        date: new Date(2026, 8, 10),
      },
      {
        label: 'gasolina',
        amount: 40,
        kind: 'provision',
        date: new Date(2026, 8, 20),
      },
    ]);
  });

  it('categoria sem provisão planejada não gera desconto', () => {
    const charges = clampProvisionSpend(
      [{ category: 'lazer', amount: 50, date: new Date(2026, 8, 10) }],
      new Map([['gasolina', 350]]),
    );

    expect(charges).toEqual([]);
  });
});

/**
 * Cenário real de setembro/2026 que motivou a mudança: Gasolina tem R$ 350
 * provisionados no mês; o usuário lançou uma compra real de R$ 239,35 no
 * cartão e, antes disso, já tinha R$ 595,14 de gasto bruto aparecendo na
 * semana 2 — o dobro do que devia, porque a provisão já reserva o dinheiro em
 * `calculateSummary` e não era descontada aqui.
 */
describe('provisão de categoria — cenário de setembro/2026', () => {
  const ciclo = { start: new Date(2026, 8, 4), end: new Date(2026, 9, 3) };

  const readings = [
    { amount: 847.43, read_at: '2026-09-04T18:51:57Z' },
    { amount: 1339.96, read_at: '2026-09-09T18:59:04Z' },
    { amount: 1398.69, read_at: '2026-09-11T18:26:26Z' },
    { amount: 1935.1, read_at: '2026-09-15T13:52:51Z' },
  ];

  const provisionCharges = clampProvisionSpend(
    [{ category: 'gasolina', amount: 239.35, date: new Date(2026, 8, 15) }],
    new Map([['gasolina', 350]]),
  );

  const result = calculateCycleSpend({
    cycle: ciclo,
    totalWeeks: 5,
    readings,
    charges: provisionCharges,
    startsAtZero: true,
  });

  it('semana 2 sobe R$ 595,14 de bruto, mas desconta a gasolina provisionada', () => {
    const semana2 = result.weeks[1];

    expect(semana2.invoiceDelta).toBe(595.14);
    expect(semana2.appliedCharges).toBe(239.35);
    expect(semana2.spent).toBe(355.79);
  });
});

describe('linha de base', () => {
  it('ciclo zerado nao tem base: a primeira leitura ja e gasto', () => {
    const r = calculateCycleSpend({
      cycle: cicloAgosto,
      totalWeeks: 5,
      readings: [{ amount: 300, read_at: '2026-08-06T10:00:00Z' }],
      charges: [],
      startsAtZero: true,
    });

    expect(r.baseline).toBe(0);
    expect(r.weeks[0].spent).toBe(300);
    expect(r.weeks.some((w) => w.isBaseline)).toBe(false);
  });

  it('primeira leitura da vida do cartao vira base e nao conta como gasto', () => {
    const r = calculateCycleSpend({
      cycle: cicloAgosto,
      totalWeeks: 5,
      readings: [
        { amount: 300, read_at: '2026-08-06T10:00:00Z' },
        { amount: 450, read_at: '2026-08-13T10:00:00Z' },
      ],
      charges: [],
      startsAtZero: false,
    });

    expect(r.baseline).toBe(300);
    expect(r.weeks[0].spent).toBe(0);
    expect(r.weeks[0].isBaseline).toBe(true);
    expect(r.weeks[1].spent).toBe(150);
  });
});

describe('calculateCycleSpend — despesa reembolsável', () => {
  /** Ciclo do C6 de outubro: 04/10–03/11, 5 semanas. */
  const cicloOutubro = {
    start: new Date(2026, 9, 4),
    end: new Date(2026, 10, 3),
  };

  // Leituras reais: 902,25 em 06/10 (semana 1) e 3.758,61 em 13/10 (semana 2).
  const leiturasOutubro = [
    { amount: '902.25', read_at: '2026-10-06T10:13:16Z' },
    { amount: '3758.61', read_at: '2026-10-13T13:10:38Z' },
  ];

  const seguro = (date: Date): CycleCharge => ({
    label: 'Seguro Prius',
    amount: 2510.61,
    kind: 'reimbursable',
    date,
  });

  it('entra na primeira leitura do dia da compra em diante, não na semana da compra', () => {
    // Seguro pago em 10/10 (semana 1), mas a fatura só o mostrou na leitura
    // de 13/10 (semana 2) — é ali que ele precisa ser descontado.
    const result = calculateCycleSpend({
      cycle: cicloOutubro,
      totalWeeks: 5,
      readings: leiturasOutubro,
      charges: [seguro(new Date(2026, 9, 10))],
      startsAtZero: true,
    });

    expect(result.weeks[0].spent).toBe(902.25);
    expect(result.weeks[1].invoiceDelta).toBe(2856.36);
    expect(result.weeks[1].appliedCharges).toBe(2510.61);
    expect(result.weeks[1].spent).toBe(345.75);
    expect(result.totalSpent).toBe(1248);
    expect(result.totalUnapplied).toBe(0);
  });

  it('compra no mesmo dia de uma leitura entra nessa leitura', () => {
    const result = calculateCycleSpend({
      cycle: cicloOutubro,
      totalWeeks: 5,
      readings: leiturasOutubro,
      charges: [seguro(new Date(2026, 9, 13))],
      startsAtZero: true,
    });

    expect(result.weeks[1].spent).toBe(345.75);
  });

  it('compra que nenhuma leitura viu ainda não é descontada', () => {
    const result = calculateCycleSpend({
      cycle: cicloOutubro,
      totalWeeks: 5,
      readings: leiturasOutubro,
      charges: [seguro(new Date(2026, 9, 15))],
      startsAtZero: true,
    });

    expect(result.totalApplied).toBe(0);
    expect(result.totalUnapplied).toBe(0);
    expect(result.weeks[1].spent).toBe(2856.36);
  });

  it('compra já dentro da linha de base não é descontada', () => {
    // Primeira leitura do cartão: 902,25 já contém a compra de 05/10 e não
    // é gasto — não há delta de onde tirá-la.
    const result = calculateCycleSpend({
      cycle: cicloOutubro,
      totalWeeks: 5,
      readings: leiturasOutubro,
      charges: [{ ...seguro(new Date(2026, 9, 5)), amount: 500 }],
      startsAtZero: false,
    });

    expect(result.totalApplied).toBe(0);
    expect(result.weeks[1].spent).toBe(2856.36);
  });

  it('sem data, é ignorada', () => {
    const result = calculateCycleSpend({
      cycle: cicloOutubro,
      totalWeeks: 5,
      readings: leiturasOutubro,
      charges: [{ ...seguro(new Date()), date: null }],
      startsAtZero: true,
    });

    expect(result.totalApplied).toBe(0);
  });
});

describe('calculateCycleSpend — parcela de compra feita durante o ciclo', () => {
  // Caso real (dez/2026, C6 fecha dia 4): ciclo 04/12–03/01, 5 semanas.
  // "Mentoria" 12× 299,75 comprada e lançada em 17/12, junto com o aluguel
  // reembolsável de 4.800 — leitura de 17/12 pulou de 1.290,46 para 6.574,86.
  const cicloDezembro = {
    start: new Date(2026, 11, 4),
    end: new Date(2027, 0, 3),
  };
  const readings = [
    { amount: 32.72, read_at: '2026-12-04T14:56:44Z' },
    { amount: 467, read_at: '2026-12-08T11:33:15Z' },
    { amount: 570.92, read_at: '2026-12-10T15:07:17Z' },
    { amount: 588.78, read_at: '2026-12-11T14:19:49Z' },
    { amount: 1290.46, read_at: '2026-12-14T20:15:54Z' },
    { amount: 6574.86, read_at: '2026-12-17T20:46:16Z' },
  ];
  const outras: CycleCharge[] = [
    { label: 'Claude', amount: 110, kind: 'subscription', day: 16 },
    { label: 'Google One', amount: 9.99, kind: 'subscription', day: 13 },
    { label: 'Amazon', amount: 19.9, kind: 'subscription', day: 5 },
    { label: 'Smart Nutri', amount: 13.52, kind: 'subscription', day: 4 },
    { label: 'mercado', amount: 19.99, kind: 'provision', date: new Date(2026, 11, 2) },
    { label: 'mercado', amount: 180, kind: 'provision', date: new Date(2026, 11, 8) },
    { label: 'mercado', amount: 150, kind: 'provision', date: new Date(2026, 11, 14) },
    { label: 'gasolina', amount: 100, kind: 'provision', date: new Date(2026, 11, 14) },
    {
      label: 'Pirenópolis',
      amount: 4800,
      kind: 'reimbursable',
      date: new Date(2026, 11, 17, 17, 37),
    },
  ];

  const calc = (mentoria: CycleCharge) =>
    calculateCycleSpend({
      cycle: cicloDezembro,
      totalWeeks: 5,
      readings,
      charges: [...outras, mentoria],
      startsAtZero: true,
    });

  it('com data, a parcela é descontada na semana em que entrou na fatura', () => {
    const r = calc({
      label: 'Mentoria',
      amount: 299.75,
      kind: 'installment',
      date: new Date(2026, 11, 17, 17, 44),
    });

    expect(r.weeks[0].spent).toBe(337.51);
    expect(r.weeks[1].spent).toBe(534.2);
    expect(r.totalUnapplied).toBe(0);
  });

  it('sem data, segue na virada (compra antiga) — o comportamento que errava aqui', () => {
    const r = calc({ label: 'Mentoria', amount: 299.75, kind: 'installment' });

    expect(r.weeks[0].spent).toBe(37.76);
    expect(r.weeks[1].spent).toBe(833.95);
  });

  it('parcela nova sem leitura depois da compra ainda não é descontada', () => {
    const r = calculateCycleSpend({
      cycle: cicloDezembro,
      totalWeeks: 5,
      readings: readings.slice(0, 5),
      charges: [
        {
          label: 'Mentoria',
          amount: 299.75,
          kind: 'installment',
          date: new Date(2026, 11, 17),
        },
      ],
      startsAtZero: true,
    });

    expect(r.totalApplied).toBe(0);
  });
});
