// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { createAnchor, findAnchorChain, strategyA_NormContext, strategyB_NormText, strategyC_HeadTail, strategyD_FuzzyMessage, strategyE_Structural, getScrollContainer } from './anchoring';
import { Marker } from '../types/marker';

describe('Anchoring Strategies', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    if (!Range.prototype.getBoundingClientRect) {
      Range.prototype.getBoundingClientRect = () => ({ top: 100, bottom: 120, left: 10, right: 50, width: 40, height: 20, x: 10, y: 100, toJSON: () => {} });
    }
  });

  function setupFixture() {
    document.body.innerHTML = `
      <div id="scroll-container" style="overflow-y: auto;">
        <div data-testid="conversation-turn-3">
          <div data-message-author-role="assistant" data-message-id="msg-123">
            <p id="p1">Here is some <b>bold</b> text and a <span class="katex"><span class="katex-mathml">E=mc^2</span><span class="katex-html">E=mc^2</span></span>.</p>
            <ul id="ul1">
              <li id="li1">List item 1 with “curly quotes”</li>
              <li id="li2">List item 2 with   spaces</li>
            </ul>
            <pre><code id="code1">const a = 1;\nconst b = 2;</code></pre>
            <p id="p2">Repeated phrase here.</p>
            <p id="p3">Repeated phrase here.</p>
            <p id="p4">A very long paragraph that goes on and on and on and on and on and on and on and on and on and on and on and on and on and on and on and on.</p>
          </div>
        </div>
      </div>
    `;
    const sc = document.getElementById('scroll-container')!;
    Object.defineProperty(sc, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(sc, 'clientHeight', { value: 500, configurable: true });
    Object.defineProperty(sc, 'scrollTop', { value: 200, configurable: true });
  }

  it('runs table-driven tests for anchoring', () => {

    const testCases = [
      {
        name: 'Exact match after whitespace collapse',
        setup: () => {
          const li = document.getElementById('li2')!;
          const range = document.createRange();
          range.setStart(li.firstChild!, 12);
          range.setEnd(li.firstChild!, 25);
          return { range, mutate: () => { li.innerHTML = 'List item 2 with spaces'; } };
        }
      },
      {
        name: 'Fuzzy match (edited message)',
        setup: () => {
          const li = document.getElementById('li1')!;
          const range = document.createRange();
          range.setStart(li.firstChild!, 0);
          range.setEnd(li.firstChild!, 31);
          return { range, mutate: () => { li.innerHTML = 'List item 1 with "straight quotes" and some edits'; } };
        }
      },
      {
        name: 'HeadTail match (long text modified in middle)',
        setup: () => {
          const p = document.getElementById('p4')!;
          const range = document.createRange();
          range.setStart(p.firstChild!, 0);
          range.setEnd(p.firstChild!, p.firstChild!.textContent!.length);
          return { range, mutate: () => { p.innerHTML = 'A very long paragraph that goes on and on and on and on and something else entirely in the middle and on and on and on and on and on and on and on.'; } };
        }
      },
      {
        name: 'Structural (Repeated phrase, first one)',
        setup: () => {
          const p = document.getElementById('p2')!;
          const range = document.createRange();
          range.setStart(p.firstChild!, 0);
          range.setEnd(p.firstChild!, 15);
          return { range, mutate: () => { /* no change, but exact match might pick the wrong one without context/structural */ } };
        }
      }
    ];

    const resultsTable: any[] = [];
    let chainPasses = 0;

    for (const tc of testCases) {
      setupFixture();
      const { range, mutate } = tc.setup();

      const markerPartial = createAnchor(range);
      const marker: Marker = {
        id: 'test', chatUrl: 'https://chatgpt.com/c/1', createdAt: 1, text: '', before: '', after: '',
      };
      Object.assign(marker, markerPartial);

      mutate();

      const root = document.body;
      const resA = !!strategyA_NormContext(root, marker);
      const resB = !!strategyB_NormText(root, marker);
      const resC = !!strategyC_HeadTail(root, marker);
      const resD = !!strategyD_FuzzyMessage(root, marker);
      const resE = !!strategyE_Structural(root, marker);

      const chainRes = findAnchorChain(root, marker);
      if (chainRes) chainPasses++;

      resultsTable.push({
        TestCase: tc.name,
        A: resA,
        B: resB,
        C: resC,
        D: resD,
        E: resE,
        ChainPassed: !!chainRes,
        ChainStrategy: chainRes ? chainRes.strategy : 'None'
      });
    }

    console.table(resultsTable);
    console.log(`Chain Pass Rate: ${(chainPasses / testCases.length) * 100}%`);
    expect(chainPasses).toBe(testCases.length);
  });

  it('detects correct scroll container', () => {
    setupFixture();
    const sc = document.getElementById('scroll-container')!;
    const p = document.querySelector('p')!;
    const container = getScrollContainer(p);
    expect(container).toBe(sc);
  });
});
