import { describe, it, expect } from 'vitest';
import { evaluateSheet, parseLiteral, formatValue, indexToCol, colToIndex } from '../src/formula.js';

describe('fórmulas', () => {
  it('soma, média e aritmética', () => {
    const v = evaluateSheet({ A1: '10', A2: '20', A3: '1,5', B1: '=SOMA(A1:A3)', B2: '=MÉDIA(A1;A2)', B3: '=A1*2+A2/4^2', B4: '=SUM(A1,A2)' });
    expect(v.B1).toBe(31.5);
    expect(v.B2).toBe(15);
    expect(v.B3).toBe(21.25);
    expect(v.B4).toBe(30);
  });
  it('SE, comparações e texto', () => {
    const v = evaluateSheet({ A1: '7', B1: '=SE(A1>5;"alto";"baixo")', B2: '="Total: "&A1', B3: '=A1<>7', B4: '=E(A1>1;A1<10)' });
    expect(v.B1).toBe('alto');
    expect(v.B2).toBe('Total: 7');
    expect(v.B3).toBe(false);
    expect(v.B4).toBe(true);
  });
  it('erros', () => {
    const v = evaluateSheet({ A1: '=A2', A2: '=A1', B1: '=1/0', B2: '=FOO(1)', B3: '=1+', B4: '="a"*2' });
    expect(v.A1.error).toBe('#CICLO!');
    expect(v.B1.error).toBe('#DIV/0!');
    expect(v.B2.error).toBe('#NOME?');
    expect(v.B3.error).toBe('#ERRO!');
    expect(v.B4.error).toBe('#VALOR!');
  });
  it('erro se propaga', () => {
    const v = evaluateSheet({ A1: '=1/0', A2: '=A1+1' });
    expect(v.A2.error).toBe('#DIV/0!');
  });
  it('intervalos ignoram texto, CONT.NÚM e ARRED', () => {
    const v = evaluateSheet({ A1: '2', A2: 'texto', A3: '3', B1: '=SOMA(A1:A3)', B2: '=CONT.NÚM(A1:A3)', B3: '=ARRED(2/3;2)', B4: '=MÁXIMO(A1:A3)' });
    expect(v.B1).toBe(5);
    expect(v.B2).toBe(2);
    expect(v.B3).toBe(0.67);
    expect(v.B4).toBe(3);
  });
  it('números no formato brasileiro', () => {
    expect(parseLiteral('1.234,56')).toBe(1234.56);
    expect(parseLiteral('R$ 12,90')).toBe(12.9);
    expect(parseLiteral('15%')).toBe(0.15);
    expect(parseLiteral('abc')).toBe('abc');
    expect(formatValue(1234.5)).toBe('1.234,5');
  });
  it('colunas', () => {
    expect(indexToCol(0)).toBe('A');
    expect(indexToCol(26)).toBe('AA');
    expect(colToIndex('AB')).toBe(27);
  });
});
