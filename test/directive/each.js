import { tick, time } from "wait-please"
import sprae from '../../sprae.js'
// import sprae from '../../micro.js'
import h from "hyperf";
import test, { any, is, ok } from "tst";
import { store } from '../../store.js'
import { use, signal, batch, untracked } from '../../core.js'


test.skip('each: top-level list', async () => {
  let el = h`<x :each="item in items" :text="item.x"/>`
  sprae(el, { items: [{ x: 1 }] })
  await tick()
  is(el.outerHTML, `<x>1</x>`)
})

test('each: number', async () => {
  let el = h`<div><x :each="i, i0 in 3" :text="[i, i0]"/></div>`
  sprae(el)
  is(el.innerHTML, `<x>1,0</x><x>2,1</x><x>3,2</x>`)
})

test('each: filter expression', async () => {
  // Filter expressions are reactive - no function wrapper needed
  let el = h`<div><x :each="item in items.filter(i => i > min)" :text="item"/></div>`
  let state = sprae(el, { items: [1, 2, 3, 4, 5], min: 2 })
  await tick()
  is(el.innerHTML, `<x>3</x><x>4</x><x>5</x>`)

  state.min = 3
  await tick()
  is(el.innerHTML, `<x>4</x><x>5</x>`)

  state.items.push(6)
  await tick()
  is(el.innerHTML, `<x>4</x><x>5</x><x>6</x>`)
})

test('each: rhs with in/of substrings (includes, indexOf)', async () => {
  // `/\bin|of\b/` used to match the `in` of `includes`, truncating the expression
  let el = h`<div><x :each="item in items.filter(i => i.includes(q))" :text="item"/></div>`
  let state = sprae(el, { items: ['apple', 'banana', 'cherry'], q: 'an' })
  await tick()
  is(el.innerHTML, `<x>banana</x>`)

  state.q = 'e'
  await tick()
  is(el.innerHTML, `<x>apple</x><x>cherry</x>`)

  let el2 = h`<div><x :each="item of items.filter(i => i.indexOf(q) >= 0)" :text="item"/></div>`
  sprae(el2, { items: ['apple', 'banana'], q: 'app' })
  await tick()
  is(el2.innerHTML, `<x>apple</x>`)
})

test("each: array full", async () => {
  let el = h`<p>
    <span :each="a in b" :text="a"></span>
  </p>`;

  const params = sprae(el, { b: [0] });
  await tick()
  is(el.innerHTML, "<span>0</span>");

  console.log("--items[0]=1");
  params.b[0] = 1;
  await tick()
  is(el.innerHTML, "<span>1</span>");

  console.log("--items[1]=3");
  params.b[1] = 3;
  await tick();
  is(el.innerHTML, `<span>1</span><span>3</span>`);

  console.log("--items=[2,3]");
  params.b = [2, 3];
  // params.b[0] = 2
  await tick();
  is(el.innerHTML, "<span>2</span><span>3</span>");

  console.log("--items[0]=1");
  params.b[0] = 1;
  await tick()
  is(el.innerHTML, "<span>1</span><span>3</span>");

  console.log("--items.shift()");
  params.b.shift();
  await tick();
  is(el.innerHTML, "<span>3</span>");

  console.log("--items.length=2");
  params.b.length = 2;
  await tick();
  is(el.innerHTML, "<span>3</span><span></span>");

  console.log("--items.pop()");
  params.b.pop();
  await tick();
  is(el.innerHTML, "<span>3</span>");

  console.log("--items=[]");
  params.b = [];
  await tick();
  is(el.innerHTML, "");

  console.log("--items=null");
  params.b = null;
  await tick();
  is(el.innerHTML, "");
});

test('each: clear evicts keyed rows (stale rowMap regression)', async () => {
  // clear after a keyed run takes the positional shrink path, which must evict rows
  // from rowMap — else rows leak (unbounded memory across run/clear cycles) and a
  // re-added item identity resolves to a disposed row that never re-enters the DOM
  let el = h`<div><x :each="item in items" :text="item.x"></x></div>`
  let state = sprae(el, { items: [] })

  state.items = [{ x: 1 }, { x: 2 }]
  await tick()
  is(el.innerHTML, `<x>1</x><x>2</x>`)

  state.items = [] // first clear: full-reset path
  await tick()

  state.items = [{ x: 3 }, { x: 4 }]
  await tick()
  let c = state.items[0] // keep reactive item identity (rowMap key)

  state.items = [] // clear after keyed run: shrink path — must evict
  await tick()
  is(el.innerHTML, ``)

  state.items = [{ x: 5 }]
  await tick()
  is(el.innerHTML, `<x>5</x>`)

  // keyed diff path (non-empty → non-empty): stale row for c would swallow this item
  state.items = [c, state.items[0]]
  await tick()
  is(el.innerHTML, `<x>3</x><x>5</x>`)
})

test('each: bulk clear disposes every keyed row', async () => {
  let el = h`<div><x :each="item in items" :mount="() => () => disposed.push(item.id)"></x></div>`
  let state = sprae(el, { items: [{ id: 1 }, { id: 2 }, { id: 3 }], disposed: [] })

  state.items = []
  await tick()

  is(el.innerHTML, ``)
  is([...state.disposed], [1, 2, 3])
})

test('each: row-scope writes stay local, state writes pass through', async () => {
  // unknown var assigned in a row expr becomes a row-local (scope-chain receiver), not a state prop;
  // an existing state prop assigned in a row expr writes through to state
  let el = h`<div><x :each="item in items" :fx="loc = item * 10" :text="loc"></x></div>`
  let state = sprae(el, { items: [1, 2], shared: 0 })
  await tick()
  is(el.innerHTML, `<x>10</x><x>20</x>`)
  is(state.loc, undefined, 'row-local does not leak to state')

  let el2 = h`<div><y :each="item in items" :fx="shared = item"></y></div>`
  let state2 = sprae(el2, { items: [1, 2], shared: 0 })
  await tick()
  is(state2.shared, 2, 'state prop write passes through')
})

test('each: item var shadows same-named index default', async () => {
  // `:each="$ in items"` — $ is both item var and default idx name; item accessor must win
  let el = h`<div><x :each="$ in items" :text="$"></x></div>`
  sprae(el, { items: [7, 8] })
  await tick()
  is(el.innerHTML, `<x>7</x><x>8</x>`)
})

test('each: nested loops keep the outer item and index', async () => {
  // row scopes chain onto the enclosing row scope; the row-data symbols must be per-directive,
  // or the inner rows' data satisfies the outer accessor and `r` reads as the inner item
  let el = h`<div><i :each="r in rows"><b :each="c in cols" :text="c + r"></b></i></div>`
  sprae(el, { rows: [1, 2], cols: ['A', 'B'] })
  await tick()
  is(el.innerHTML, `<i><b>A1</b><b>B1</b></i><i><b>A2</b><b>B2</b></i>`)
})

test('each: nested loops keep the outer index', async () => {
  let el = h`<div><i :each="r, ri in rows"><b :each="c, ci in cols" :text="ri + ':' + ci"></b></i></div>`
  sprae(el, { rows: [1, 2], cols: ['A', 'B'] })
  await tick()
  is(el.innerHTML, `<i><b>0:0</b><b>0:1</b></i><i><b>1:0</b><b>1:1</b></i>`)
})

test('each: three levels of nesting stay distinct', async () => {
  let el = h`<div><i :each="a in as"><u :each="b in bs"><b :each="c in cs" :text="a + b + c"></b></u></i></div>`
  sprae(el, { as: ['x'], bs: ['y'], cs: ['z', 'w'] })
  await tick()
  is(el.innerHTML, `<i><u><b>xyz</b><b>xyw</b></u></i>`)
})

test('each: bulk clear/replace preserves non-row siblings', async () => {
  // clear & replace-all take the bulk removal path (replaceChildren) — text and
  // element siblings outside the row run must survive intact
  let el = h`<div><b>head</b> <x :each="item in items" :text="item.x"></x> <i>tail</i></div>`
  let state = sprae(el, { items: [{ x: 1 }, { x: 2 }] })
  await tick()
  is(el.innerHTML, `<b>head</b> <x>1</x><x>2</x> <i>tail</i>`)

  state.items = [{ x: 3 }, { x: 4 }] // replace-all: nothing reused
  await tick()
  is(el.innerHTML, `<b>head</b> <x>3</x><x>4</x> <i>tail</i>`)

  state.items = []
  await tick()
  is(el.innerHTML, `<b>head</b>  <i>tail</i>`)

  state.items = [{ x: 5 }]
  await tick()
  is(el.innerHTML, `<b>head</b> <x>5</x> <i>tail</i>`)
})

test('each: array internal signal reassign', async () => {
  let el = h`<p><span :each="a in b" :text="a"></span></p>`;

  let s
  const params = sprae(el, { b: signal([s = signal(0)]) });

  is(el.innerHTML, "<span>0</span>", 'signal([signal(0)])');

  console.log('---b[0].value = 1')
  params.b[0].value = 1;
  await tick()
  is(el.innerHTML, "<span>1</span>", 'html');

  console.log('---b=[signal(2)]')
  // params.b.value[0] = signal(2);
  // params.b.value = [...params.b.value]
  params.b = [signal(2)];
  await tick();
  is(el.innerHTML, "<span>2</span>", 'b.value = [signal(2)]');

  console.log("------b.value[0].value=3");
  params.b[0].value = 3;
  await tick()
  is(el.innerHTML, "<span>3</span>", 'b.value[0].value = 3');

})

test("each: array length ops", async () => {
  let el = h`<p><span :each="a in b" :text="a"></span></p>`;
  console.log('---b=[0]')
  const params = sprae(el, { b: [0] });

  await tick()
  is(el.innerHTML, "<span>0</span>");

  console.log('---b.length = 2')
  params.b.length = 2;
  await tick()
  is(el.innerHTML, "<span>0</span><span></span>");

  console.log('---b.pop()')
  params.b.pop();
  await tick()
  is(el.innerHTML, "<span>0</span>");

  console.log('---b.shift()')
  params.b.shift();
  await tick()
  is(el.innerHTML, "");

  console.log('---b.push(1,2)')
  params.b.push(1, 2);
  await tick()
  is(el.innerHTML, "<span>1</span><span>2</span>");

  console.log('---b.pop()')
  params.b.pop();
  await tick()
  is(el.innerHTML, "<span>1</span>");
});

test("each: object", async () => {
  let el = h`<p>
    <span :each="x,key in b" :text="[key,x]"></span>
  </p>`;

  const params = sprae(el, { b: null });

  is(el.innerHTML, "");
  console.log("---set 1,2");
  params.b = { x: 1, y: 2 };
  await tick();
  is(el.innerHTML, "<span>x,1</span><span>y,2</span>");
  console.log("---b = {}");
  params.b = {};
  await tick();
  is(el.innerHTML, "");
  params.b = null;
  await tick();
  is(el.innerHTML, "");
});

test("each: #12 - changing internal object prop", async () => {
  let el = h`<div>
    <x :each="o in obj" :text="o"></x>
  </div>`;
  const state = sprae(el, { obj: { a: "a", b: "b" } });
  // console.log(el.outerHTML)
  is(el.outerHTML, `<div><x>a</x><x>b</x></div>`);
  console.log("-----set a");
  state.obj.a = "newvala"; // :each not working after this
  await tick()
  is(el.outerHTML, `<div><x>newvala</x><x>b</x></div>`);
  console.log("-----set c");
  state.obj.c = "c";
  await tick()
  is(el.outerHTML, `<div><x>newvala</x><x>b</x><x>c</x></div>`);
});

test("each: #12a - changing internal array prop", async () => {
  let el = h`<div>
    <x :each="o in arr" :text="o"></x>
  </div>`;
  const state = sprae(el, { arr: ["a", "b"] });
  // console.log(el.outerHTML)
  is(el.outerHTML, `<div><x>a</x><x>b</x></div>`);
  console.log("-----set a");
  state.arr[0] = "newvala"; // :each not working after this
  await tick()
  is(el.outerHTML, `<div><x>newvala</x><x>b</x></div>`);
  state.arr[1] = "c"; // :each not working after this
  await tick()
  is(el.outerHTML, `<div><x>newvala</x><x>c</x></div>`);
});

test("each: loop within loop", async () => {
  let el = h`<p>
    <x :each="b in c"><y :each="a in b" :text="a"></y></x>
  </p>`;

  const params = sprae(el, {
    c: [
      [1, 2],
      [3, 4],
    ],
  });

  is(el.innerHTML, "<x><y>1</y><y>2</y></x><x><y>3</y><y>4</y></x>");
  params.c = [
    [5, 6],
    [3, 4],
  ];
  await tick();
  is(el.innerHTML, "<x><y>5</y><y>6</y></x><x><y>3</y><y>4</y></x>");
  // params.c[1] = [7, 8];
  params.c = [params.c[0], [7, 8]];
  await tick();
  is(el.innerHTML, "<x><y>5</y><y>6</y></x><x><y>7</y><y>8</y></x>");
  // is(el.innerHTML, '<span>1</span><span>2</span>')
  params.c = [];
  await tick();
  is(el.innerHTML, "");
  // params.b = null
  // is(el.innerHTML, '')
});

test("each: fragments single", async () => {
  await tick()
  let el = h`<p>
    <template :each="a in b"><span :text="a"/></template>
  </p>`;

  const params = sprae(el, { b: [1] });

  is(el.innerHTML, "<span>1</span>");
  await tick()
  params.b = [1, 2];
  await tick()
  is(el.innerHTML, "<span>1</span><span>2</span>");
  console.log("params.b=[]");
  params.b = [];
  await tick()
  is(el.innerHTML, "");
  params.b = null;
  is(el.innerHTML, "");
});

test("each: fragments multiple", async () => {
  let el = h`<p>
    <template :each="v, i in b"><x :text="i"/><x :text="v"/></template>
  </p>`;

  const b = signal([1]);
  const params = sprae(el, { b });

  is(el.innerHTML, "<x>0</x><x>1</x>");
  b.value = [1, 2];
  await tick()
  is(el.innerHTML, "<x>0</x><x>1</x><x>1</x><x>2</x>");
  console.log("b.value=[]");
  b.value = [];
  await tick()
  is(el.innerHTML, "");
  params.b = null;
  is(el.innerHTML, "");
});

test("each: fragments direct", async () => {
  let el = h`<p>
    <template :each="a in b" :text="a"></template>
  </p>`;

  const b = signal([1]);
  const params = sprae(el, { b });

  is(el.innerHTML, "1");

  console.log("b.value=[1,2]");
  b.value = [1, 2];
  await tick()
  is(el.innerHTML, "12");

  console.log("b.value=[]");
  b.value = [];
  await tick()
  is(el.innerHTML, "");
  params.b = null;
  await tick()
  is(el.innerHTML, "");
});

test('each: fragment with condition', async () => {
  let el = h`<p>
    <template :each="a in b" :if="a!=1" :text="a"></template>
  </p>`;

  const b = signal([1, 2]);
  const params = sprae(el, { b });

  is(el.innerHTML, "2");
  b.value = [1];
  await tick()
  is(el.innerHTML, "");
  console.log("b.value=[]");
  b.value = [];
  await tick()
  is(el.innerHTML, "");
  params.b = null;
  is(el.innerHTML, "");
});

test('each: quote rotator survives array swap with nested scope', async () => {
  let el = document.createElement('div')
  el.innerHTML = `
    <div class="quotes-carousel">
      <figure class="quote" :each="(q, i) in quotes" :class="{active: i === qi}">
        <blockquote :text="q.text"></blockquote>
      </figure>
    </div>
    <div :scope="state">
      <form :if="step === 'password'">
        <div :scope="{showPw: false}">
          <input :type="showPw ? 'text' : 'password'">
        </div>
      </form>
    </div>
  `

  const welcomeQuotes = [{ text: 'w1' }, { text: 'w2' }, { text: 'w3' }]
  const managerQuotes = [{ text: 'm1' }, { text: 'm2' }, { text: 'm3' }]

  const state = sprae(el, {
    state: null,
    quotes: welcomeQuotes,
    qi: 1,
    step: 'email',
  })
  state.state = state

  await tick(2)
  is(el.querySelectorAll('.quote').length, 3, 'preserves static quote class on init')
  is(el.querySelectorAll('.quote.active').length, 1, 'has one active quote on init')
  is(el.querySelector('.quote.active blockquote')?.textContent, 'w2', 'initial active quote')

  state.step = 'password'
  state.quotes = managerQuotes
  state.qi = 0
  await tick(2)

  is(el.querySelectorAll('.quote').length, 3, 'renders swapped quote set')
  is(el.querySelectorAll('.quote.active').length, 1, 'keeps one active quote after swap')
  ok(['m1', 'm2', 'm3'].includes(el.querySelector('.quote.active blockquote')?.textContent), 'active quote stays within swapped set')
})

test("each: loop with condition", async () => {
  let el = h`<p>
  <span :each="a in b" :if="a!=1" :text="a"></span>
  </p>`;

  const params = sprae(el, { b: [0, 1, 2] });

  is(el.innerHTML, "<span>0</span><span>2</span>");

  console.log('---b=[2, 0, 1]')
  params.b = [2, 0, 1];
  await tick();
  is(el.innerHTML, "<span>2</span><span>0</span>");

  console.log('---b=null')
  params.b = null;
  await tick(2);
  is(el.innerHTML, "");
});

test("each: condition with loop", async () => {
  let el = h`<p>
  <span :if="c" :each="a in b" :text="a"></span>
  <span :else :text="c"></span>
  </p>`;

  const params = sprae(el, { b: [1, 2], c: false });

  await tick()
  is(el.innerHTML, "<span>false</span>");

  console.log('---c=true')
  params.c = true;
  await tick();
  is(el.innerHTML, "<span>1</span><span>2</span>");

  console.log('---b=[1]')
  params.b = [1];
  await tick();
  is(el.innerHTML, "<span>1</span>");

  console.log('---b=null')
  params.b = null;
  await tick();
  is(el.innerHTML, "");
  console.log("c=false");

  console.log('---c=false')
  params.c = false;
  await tick();
  is(el.innerHTML, "<span>false</span>");
});

test("each: loop within condition", async () => {
  let el = h`<p>
    <x :if="a==1"><y :each="i in a" :text="i"></y></x>
    <x :else :if="a==2"><y :each="i in a" :text="-i"></y></x>
  </p>`;

  const params = sprae(el, { a: signal(1) });

  is(el.innerHTML, "<x><y>1</y></x>");
  params.a = 2;
  await tick();
  is(el.innerHTML, "<x><y>-1</y><y>-2</y></x>");
  params.a = 0;
  await tick();
  is(el.innerHTML, "");
});

test("each: condition within loop", async () => {
  let el = h`<p>
    <x :each="a in b">
      <if :if="a==1" :text="'1:'+a"></if>
      <elif :else :if="a==2" :text="'2:'+a"></elif>
      <else :else :text="a"></else>
    </x>
  </p>`;

  const params = sprae(el, { b: [1, 2, 3] });

  await tick(2);
  is(el.innerHTML, "<x><if>1:1</if></x><x><elif>2:2</elif></x><x><else>3</else></x>");

  console.log('---b=[2]');
  params.b = [2];
  await tick();
  is(el.innerHTML, "<x><elif>2:2</elif></x>");

  console.log('---b=null');
  params.b = null;
  await tick();
  is(el.innerHTML, "");
});

test('each: items refer to current el', async () => {
  // NOTE: the problem here is that the next items can subscribe to `el` defined in root state (if each hasn't created scope), that will cause unnecessary :x effect
  let el = h`<div><x :each="x in 3" :data-x="x" :scope="{el:null}" :mount="e=>(console.log('ref',e),el=e)" :x="console.log('x',this,el),log.push(x, el.dataset.x)"></x></div>`;
  let log = signal([]);
  let state = sprae(el, { log, untracked });
  await tick(2);
  any([...state.log], [[1, "1", 2, "2", 3, "3"], [3, "3", 2, "2", 1, "1"]]);
});

test("each: unkeyed", async () => {
  let el = h`<div><x :each="x, i in xs" :text="x"></x></div>`;
  let state = sprae(el, { xs: signal([1, 2, 3]) });
  is(el.children.length, 3);
  is(el.textContent, "123");
  // let first = el.firstChild
  state.xs = [1, 3, 2];
  await tick();
  // is(el.firstChild, first)
  is(el.textContent, "132");
  console.log('-------- set 333')
  state.xs = [3, 3, 3];
  await tick();
  is(el.textContent, "333");
  // is(el.firstChild, first)
});

test("each: expression as source", async () => {
  let el = h`<div><x :each="i in (x || 2)" :text="i"></x></div>`;
  sprae(el, { x: 0 });
  is(el.innerHTML, `<x>1</x><x>2</x>`);
});

test("each: unmounted elements call dispose", async () => {
  // NOTE: each is unkeyed - elements are reused by index, so disposal happens on the LAST element
  let el = h`<div><x :each="item in items" :mount="e => (inits.push(item), () => disposes.push(item))"></x></div>`
  let state = sprae(el, { items: [1, 2, 3], inits: [], disposes: [] })
  is(el.innerHTML, `<x></x><x></x><x></x>`)
  is([...state.inits], [1, 2, 3])
  is([...state.disposes], [])

  console.log('---shrink via splice')
  state.items.splice(1, 1)
  await tick()
  is(el.innerHTML, `<x></x><x></x>`)
  is(state.disposes.length, 1, 'splice disposes removed element')

  console.log('---remove all')
  state.items = []
  await tick()
  is(el.innerHTML, ``)
  is(state.disposes.length, 3, 'all 3 disposed')
});

test("each: internal children get updated by state update, also: update by running again", async () => {
  let el = h`<><x :each="item, idx in items" :text="item" :key="idx"></x></>`;
  let state = sprae(el, { items: signal([1, 2, 3]) });
  is(el.textContent, "123");
  console.log('----items=[2,2,3]')
  state.items = [2, 2, 3];
  await tick();
  is(el.textContent, "223");
  console.log("items = [0, 2, 3]");
  state.items = [0, 2, 3];
  // state = sprae(el, { items: [0, 2, 3] });
  await tick();
  is(el.textContent, "023");
  // NOTE: this doesn't update items, since they're new array
  console.log("-----state.items[0] = 1");
  state.items[0] = 1;
  state.items = [...state.items];
  await tick();
  is(el.textContent, "123");
});

test("each: :id and others must receive value from context", () => {
  let el = h`<div><x :each="item, idx in items" :id="idx"></x></div>`;
  sprae(el, { items: [1, 2, 3] });
  is(el.innerHTML, `<x id="0"></x><x id="1"></x><x id="2"></x>`);
});

test("each: remove last", async () => {
  let el = h`<table>
    <tr :each="item in rows" :text="item.id" />
  </table>
  `;

  const rows = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];

  let s = sprae(el, {
    rows,
    remove(item) {
      const index = this.rows.findIndex((x) => x.id == item.id);
      this.rows.splice(index, 1);
    },
  });

  is(el.outerHTML, `<table><tr>1</tr><tr>2</tr><tr>3</tr><tr>4</tr><tr>5</tr></table>`);
  console.log("---Remove id 5");
  s.remove({ id: 5 });
  await tick()
  is(el.outerHTML, `<table><tr>1</tr><tr>2</tr><tr>3</tr><tr>4</tr></table>`);
});

test("each: remove first", async () => {
  let el = h`<table>
    <tr :each="item in rows" :text="item.id" />
  </table>
  `;

  const rows = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];

  let s = sprae(el, {
    rows,
    remove(item) {
      const index = this.rows.findIndex((x) => x.id == item.id);
      this.rows.splice(index, 1);
    },
  });

  is(el.outerHTML, `<table><tr>1</tr><tr>2</tr><tr>3</tr><tr>4</tr><tr>5</tr></table>`);
  console.log("Remove id 1");
  s.remove({ id: 1 });
  await tick()
  is(el.outerHTML, `<table><tr>2</tr><tr>3</tr><tr>4</tr><tr>5</tr></table>`);
});

test("each: swapping", async () => {
  let el = h`<table>
    <tr :each="item in rows" :text="item.id" />
  </table>`;

  const rows = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];

  let s = sprae(el, {
    rows,
    swap() {
      const a = this.rows[1];
      console.log(`[1]=[4]`);
      this.rows[1] = this.rows[this.rows.length - 2];
      console.log(`[4]=[1]`);
      this.rows[this.rows.length - 2] = a;
    },
  });

  is(el.outerHTML, `<table><tr>1</tr><tr>2</tr><tr>3</tr><tr>4</tr><tr>5</tr></table>`);
  s.swap();
  await tick();
  is(el.outerHTML, `<table><tr>1</tr><tr>4</tr><tr>3</tr><tr>2</tr><tr>5</tr></table>`);
});

test("each: with :scope", () => {
  let el = h`<ul><li :each="i in 3" :scope="{x:i}" :text="x"></li></ul>`;
  sprae(el);
  is(el.outerHTML, `<ul><li>1</li><li>2</li><li>3</li></ul>`);
});

test("each: subscribe to modifying list", async () => {
  let el = h`<ul>
    <li :each="item in rows" :text="item" :onremove="e=>remove(item)">
    </li>
  </ul>`;
  const state = sprae(el, {
    rows: [1],
    remove() {
      console.log('remove')
      // this.rows = []
      this.rows.length = 0
    },
  });
  is(el.outerHTML, `<ul><li>1</li></ul>`);

  // state.remove()
  console.log("---dispatch remove");
  el.querySelector("li").dispatchEvent(new window.Event("remove"));

  await tick();
  is(el.outerHTML, `<ul></ul>`);
});

test('each: unwanted extra subscription', async () => {
  let el = h`<div><x :each="item,i in (_count++, rows)"><a :text="item.label"></a></x></div>`

  const rows = signal(null)
  const state = sprae(el, { rows, _count: 0 })

  await tick()
  is(state._count, 1)

  let a = { label: signal(0) }, b = { label: signal(0) }
  console.log('--------rows.value = [a, b]')
  rows.value = [a, b]
  await tick(2)
  is(state._count, 2)
  is(el.innerHTML, `<x><a>0</a></x><x><a>0</a></x>`)

  console.log('--------rows.value[1].label.value += 2')
  b.label.value += 2
  await tick()
  is(state._count, 2)
  is(el.innerHTML, `<x><a>0</a></x><x><a>2</a></x>`)

  console.log('---------rows.value=[rows.value[0]]')
  // this thingy subscribes full list to update
  rows.value = [b]
  await tick()
  is(state._count, 3)
  is(el.innerHTML, `<x><a>2</a></x>`)

  console.log('--------rows.value[0].label += 2')
  b.label.value += 2
  await tick()
  is(state._count, 3)
  is(el.innerHTML, `<x><a>4</a></x>`)
});

test('each: batched .length updates', async () => {
  let c = 0
  let state = store({ list: [1, 2], count() { c++ } })
  let el = h`<a><b :each="x in (console.log('get each source'), count(), list)" :text="x"/></a>`
  sprae(el, state)
  await time()
  is(c, 1)
  is(el.innerHTML, `<b>1</b><b>2</b>`)

  console.log('--------list.push(3,4,5)')
  state.list.push(3, 4, 5)
  await tick()
  is(c, 1)
  is(el.innerHTML, `<b>1</b><b>2</b><b>3</b><b>4</b><b>5</b>`)

  // bump list
  batch(() => {
    console.log('--------batched list reassign')
    let list = state.list
    state.list = null
    state.list = list
  })
  await tick()
  any(c, [2, 3])
})

test.skip('each: rewrite item', async () => {
  // NOTE: item is readonly
  let el = h`<a><x :each="i in items" :text="i" :onx="e=>i++"/></a>`
  sprae(el, { items: [1, 2, 3] })
  is(el.innerHTML, `<x>1</x><x>2</x><x>3</x>`)
  el.childNodes[1].dispatchEvent(new window.Event("x"))
  is(el.innerHTML, `<x>1</x><x>3</x><x>3</x>`)
})

test('each: init within template', async () => {
  await tick()
  let el = h`<div><template :each="a in [1,2]">
      <a :x="a"><b :text="a"></b></a>
  </template></div>`;

  sprae(el);
  is(el.innerHTML, `<a x="1"><b>1</b></a><a x="2"><b>2</b></a>`)

  document.body.appendChild(el)
  console.log(el.innerHTML)
})

test('each: duplicate list #63', async () => {
  let el = h`<div><x :each="i in items" :text="i"></x><y :each="i in items" :text="i"></y></div>`
  let state = sprae(el, { items: [1, 2] })
  is(el.innerHTML, `<x>1</x><x>2</x><y>1</y><y>2</y>`)
  state.items.splice(0, 1)
  await tick()
  is(el.innerHTML, `<x>2</x><y>2</y>`)
  state.items = [3, 4]
  await tick()
  is(el.innerHTML, `<x>3</x><x>4</x><y>3</y><y>4</y>`)
})

// Regression: :if inside :each with parent scope signal dependency
// When parent signal changes, :if should re-evaluate and show/hide items
test('each: if with parent scope signal', async () => {
  let el = h`<div>
    <a :each="item in items"
       :if="item.section === activeSection"
       :text="item.text"></a>
  </div>`

  let state = sprae(el, {
    items: [
      { text: 'h2-a', section: 'sec-a' },
      { text: 'h4-a1', section: 'sec-a' },
      { text: 'h2-b', section: 'sec-b' },
      { text: 'h4-b1', section: 'sec-b' }
    ],
    activeSection: 'sec-a'
  })

  await tick()
  is(el.innerHTML, '<a>h2-a</a><a>h4-a1</a>', 'initial: only sec-a items visible')

  state.activeSection = 'sec-b'
  await tick()
  is(el.innerHTML, '<a>h2-b</a><a>h4-b1</a>', 'after change: only sec-b items visible')

  state.activeSection = 'sec-a'
  await tick()
  is(el.innerHTML, '<a>h2-a</a><a>h4-a1</a>', 'back to sec-a')
})

// Regression: :if inside :each with complex visibility function
test('each: if with visibility function accessing parent scope', async () => {
  let el = h`<nav>
    <a :each="item in items"
       :if="isVisible(item)"
       :text="item.id"></a>
  </nav>`

  let state = sprae(el, {
    items: [
      { id: 'getting-started', level: 2, section: 'getting-started' },
      { id: 'directives', level: 2, section: 'directives' },
      { id: 'text', level: 4, section: 'directives' },
      { id: 'html', level: 4, section: 'directives' },
      { id: 'modifiers', level: 2, section: 'modifiers' },
      { id: 'debounce', level: 4, section: 'modifiers' }
    ],
    activeSection: 'getting-started',
    isVisible(item) {
      return item.level === 2 || item.section === this.activeSection
    }
  })

  await tick()
  // h2s always visible, h4s only if their section matches activeSection
  is(el.innerHTML, '<a>getting-started</a><a>directives</a><a>modifiers</a>',
     'initial: only h2s visible (no h4s match getting-started)')

  state.activeSection = 'directives'
  await tick()
  is(el.innerHTML, '<a>getting-started</a><a>directives</a><a>text</a><a>html</a><a>modifiers</a>',
     'directives section: h2s + directives h4s visible')

  state.activeSection = 'modifiers'
  await tick()
  is(el.innerHTML, '<a>getting-started</a><a>directives</a><a>modifiers</a><a>debounce</a>',
     'modifiers section: h2s + modifiers h4s visible')
})

test('each: :class object with parent state comparison (cycle bug)', async () => {
  let el = h`<div>
    <span :each="t in types" :class="{'active': current === t}" :text="t"></span>
  </div>`

  let state = sprae(el, {
    types: ['a', 'b', 'c'],
    current: 'a'
  })

  await tick()
  is(el.innerHTML, '<span class="active">a</span><span>b</span><span>c</span>')

  state.current = 'b'
  await tick()
  is(el.innerHTML, '<span>a</span><span class="active">b</span><span>c</span>')

  state.current = 'c'
  await tick()
  is(el.innerHTML, '<span>a</span><span>b</span><span class="active">c</span>')
})

test('each: assignment writes through to parent scope', async () => {
  let el = h`<div>
    <button :each="item in items" :onclick="selected = item" :text="item"></button>
    <b :text="selected"></b>
  </div>`

  let state = sprae(el, {
    items: ['a', 'b', 'c'],
    selected: ''
  })

  await tick()
  el.querySelectorAll('button')[1].dispatchEvent(new el.ownerDocument.defaultView.Event('click'))
  await tick()

  is(state.selected, 'b')
  is(el.innerHTML, '<button>a</button><button>b</button><button>c</button><b>b</b>')
})

test('each: deep :if nesting + :each + item :if — false cycle on depth > 10 (mandala modal pattern)', async () => {
  let cycles = 0
  const _err = console.error
  console.error = (...args) => { if (String(args[0]).includes('Cycle')) cycles++; _err(...args) }

  let el = h`<p></p>`
  el.innerHTML = [
    '<div :if="show">',
      '<div :if="page===\'finance\'">',
        '<div :if="tab===\'expenses\'">',
          '<div :if="detail">',
            '<div :if="!editable">',
              '<div :if="detail.items?.length">',
                '<div :each="a in detail.items">',
                  '<b :if="a.ok" :text="a.name"></b>',
                  '<span :else :text="a.name"></span>',
                '</div>',
              '</div>',
            '</div>',
          '</div>',
        '</div>',
      '</div>',
    '</div>',
  ].join('')

  let state = sprae(el, {
    show: false, page: 'finance', tab: 'expenses',
    detail: null,
    get editable() { return !this.detail || this.detail.status === 'draft' },
  })
  is(el.innerHTML, '', 'hidden')

  state.show = true
  state.detail = {
    status: 'paid',
    items: [
      { ok: true, name: 'photo.png' },
      { ok: false, name: 'doc.pdf' },
    ]
  }
  await tick()
  console.error = _err

  is(cycles, 0, 'no false cycle on deep nesting (depth limit too aggressive)')
  ok(el.innerHTML.includes('photo.png'), 'image rendered')
  ok(el.innerHTML.includes('doc.pdf'), 'pdf rendered')
})


test('each: :value + :change on nested objects does not loop', async () => {
  // Reproduces: :each with array-of-objects, checkbox :value/:change on nested prop,
  // computed getter reading all items — this pattern caused browser hangs via microtask loop.
  let el = h`<div>
    <x :each="o in opts">
      <input type="checkbox" :value="o.on" :change="v => o.on = v" />
      <span :text="o.name"></span>
    </x>
    <b :text="sel"></b>
  </div>`

  let cycles = 0
  let _err = console.error
  console.error = (msg) => { if (typeof msg === 'string' && msg.includes('loop')) cycles++ }

  let state = sprae(el, {
    opts: [{name:'A', on:true}, {name:'B', on:false}, {name:'C', on:true}],
    get sel() { return this.opts.filter(i => i.on).map(i => i.name).join(', ') }
  })
  await tick()

  is(state.sel, 'A, C', 'initial computed')

  // Simulate checkbox toggle — dispatch change event like browser does
  let cb = el.querySelector('input[type=checkbox]')
  cb.checked = false
  cb.dispatchEvent(new cb.ownerDocument.defaultView.Event('change'))
  await tick(3)

  console.error = _err
  is(cycles, 0, 'no reactive loop detected')
  is(state.sel, 'C', 'computed updated after toggle')
})


test('each: reactive loop is detected and stopped', async () => {
  // An effect that reads+writes the same signal causes sync re-entry.
  // Signal backends handle this themselves:
  //   - sprae's signal.js: disposes effect after 50 sync re-entries, logs error
  //   - preact signals: throws "Cycle detected"
  let el = h`<div :fx="n = n + 1"></div>`

  let loopDetected = false
  let _err = console.error
  console.error = (msg) => { if (typeof msg === 'string' && (msg.includes('loop') || msg.includes('Cycle'))) loopDetected = true }

  try { sprae(el, { n: 0 }) } catch (e) { if (/cycle/i.test(e.message)) loopDetected = true }
  await time(200)

  console.error = _err
  is(loopDetected, true, 'loop was detected and process did not hang')
})

test('each: :each inside :if — items change while hidden', async () => {
  let el = h`<div><div :if="show"><ul><li :each="item in items" :text="item"></li></ul></div></div>`
  let s = sprae(el, { show: true, items: ['a', 'b'] })

  is(el.querySelectorAll('li').length, 2, 'initially 2 items')
  is(el.querySelector('li')?.textContent, 'a')

  s.show = false
  await time(10)
  s.items = ['x', 'y', 'z']
  s.show = true
  await time(10)

  is(el.querySelectorAll('li').length, 3, 'after re-show should have 3 items')
  is(el.querySelector('li')?.textContent, 'x', 'first item should be x')
})

test('each: :each inside :if — constant array after toggle', async () => {
  let el = h`<div><div :if="show"><select><option :each="o in opts" :value="o" :text="o"></option></select></div></div>`
  let s = sprae(el, { show: true, opts: ['a', 'b', 'c'] })

  is(el.querySelectorAll('option').length, 3, 'initially 3 options')

  s.show = false
  await time(10)
  s.show = true
  await time(10)

  is(el.querySelectorAll('option').length, 3, 'after toggle should still have 3 options')
})

test('each: js-framework-benchmark operations', async () => {
  const adjectives = ['pretty', 'large', 'big', 'small', 'tall']
  const colours = ['red', 'yellow', 'blue', 'green', 'pink']
  const nouns = ['table', 'chair', 'house', 'bbq', 'desk']
  let nextId = 1
  const buildData = (n) => Array.from({ length: n }, () => ({
    id: nextId++,
    label: `${adjectives[nextId % 5]} ${colours[nextId % 5]} ${nouns[nextId % 5]}`
  }))

  let el = h`<div>
    <table><tbody>
      <tr :each="item in data" :class="{danger: item.id === selected}">
        <td :text="item.id"></td>
        <td><a :text="item.label"></a></td>
      </tr>
    </tbody></table>
  </div>`

  let state = sprae(el, { data: [], selected: 0 })

  // Create 1k
  state.data = buildData(1000)
  await tick()
  is(el.querySelectorAll('tr').length, 1000, 'create 1k rows')

  // Update every 10th
  for (let i = 0; i < state.data.length; i += 10) state.data[i].label += ' !!!'
  await tick()
  is(el.querySelector('tr:nth-child(1) a').textContent.endsWith(' !!!'), true, 'update 10th appends !!!')
  is(el.querySelector('tr:nth-child(2) a').textContent.endsWith(' !!!'), false, 'non-10th unchanged')

  // Select row
  state.selected = state.data[5].id
  await tick()
  is(el.querySelector('tr:nth-child(6)').className, 'danger', 'select row adds class')

  // Swap rows
  let tmp = state.data[1]; state.data[1] = state.data[998]; state.data[998] = tmp
  await tick()
  is(el.querySelectorAll('tr').length, 1000, 'swap preserves count')

  // Remove row
  state.data.splice(500, 1)
  await tick()
  is(el.querySelectorAll('tr').length, 999, 'remove one row')

  // Replace 1k
  state.data = buildData(1000)
  await tick()
  is(el.querySelectorAll('tr').length, 1000, 'replace 1k rows')

  // Append 1k
  state.data.push(...buildData(1000))
  await tick()
  is(el.querySelectorAll('tr').length, 2000, 'append 1k rows')

  // Clear
  state.data = []
  await tick()
  is(el.querySelectorAll('tr').length, 0, 'clear all rows')

  // Create 10k
  let t0 = performance.now()
  state.data = buildData(10000)
  await tick()
  let dt = performance.now() - t0
  is(el.querySelectorAll('tr').length, 10000, 'create 10k rows')
  ok(dt < 5000, `create 10k took ${dt.toFixed(0)}ms (budget: 5000ms)`)
})

test('each: keyed swap moves DOM nodes', async () => {
  let el = h`<table><tr :each="item in rows"><td :text="item.id"></td></tr></table>`
  let state = sprae(el, { rows: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }] })
  await tick()
  let trs = [...el.querySelectorAll('tr')], n2 = trs[1], n4 = trs[3]
  let r = state.rows, t = r[1]; r[1] = r[3]; r[3] = t
  await tick()
  trs = [...el.querySelectorAll('tr')]
  is(trs[1].textContent, '4')
  ok(trs[1] === n4 && trs[3] === n2, 'reuses DOM nodes')
})

test('each: keyed index updates on move/delete (#76)', async () => {
  let el = h`<div><p :each="item, i in items"><x :text="i + ':' + item.text"></x><y :if="i !== 0">up</y></p></div>`
  let state = sprae(el, { items: [{ text: 'a' }, { text: 'b' }, { text: 'c' }] })
  await tick()
  is(el.innerHTML, '<p><x>0:a</x></p><p><x>1:b</x><y>up</y></p><p><x>2:c</x><y>up</y></p>')

  // move down via destructuring swap, as in #76
  let items = state.items;
  [items[0], items[1]] = [items[1], items[0]]
  await tick()
  is(el.innerHTML, '<p><x>0:b</x></p><p><x>1:a</x><y>up</y></p><p><x>2:c</x><y>up</y></p>')

  // delete head — remaining keyed rows shift indices
  state.items.splice(0, 1)
  await tick()
  is(el.innerHTML, '<p><x>0:a</x></p><p><x>1:c</x><y>up</y></p>')
})

test('each: store array replace renders correctly', async () => {
  // Keyed path (objects)
  let el = h`<div><span :each="item in items" :text="item.x"></span></div>`
  let state = sprae(el, { items: [{ x: 'a' }, { x: 'b' }, { x: 'c' }] })
  await tick()
  is(el.innerHTML, '<span>a</span><span>b</span><span>c</span>')

  state.items = [{ x: 'd' }, { x: 'e' }, { x: 'f' }]
  await tick()
  is(el.innerHTML, '<span>d</span><span>e</span><span>f</span>')

  state.items = [{ x: 'g' }]
  await tick()
  is(el.innerHTML, '<span>g</span>')

  state.items = [{ x: 'h' }, { x: 'i' }, { x: 'j' }]
  await tick()
  is(el.innerHTML, '<span>h</span><span>i</span><span>j</span>')

  // Positional path (primitives)
  let el2 = h`<div><span :each="x in items" :text="x"></span></div>`
  let s2 = sprae(el2, { items: ['a', 'b', 'c'] })
  await tick()
  is(el2.innerHTML, '<span>a</span><span>b</span><span>c</span>')

  s2.items = ['x']
  await tick()
  is(el2.innerHTML, '<span>x</span>')

  s2.items = ['p', 'q', 'r', 's']
  await tick()
  is(el2.innerHTML, '<span>p</span><span>q</span><span>r</span><span>s</span>')
})

test('each: clear + shared state rerun must not resurrect list slots', async () => {
  // deferred structural flush leaves row effects alive for a microtask after truncation —
  // their positional reads must not re-extend the raw list (13.8.1 regression: splice saw ghost length)
  let el = h`<div><y :each="id in data" :text="labels[id]"></y></div>`
  let state = sprae(el, { data: [1, 2], labels: { 1: 'a', 2: 'b' } })
  await tick()
  is(el.innerHTML, `<y>a</y><y>b</y>`)

  state.data.length = 0
  state.labels = {} // re-runs row text effects before the deferred structural flush
  await tick()
  is(el.innerHTML, '')

  state.data.splice(0, state.data.length, 5, 6)
  state.labels = { 5: 'e', 6: 'f' }
  await tick()
  is(el.innerHTML, `<y>e</y><y>f</y>`)
})

test('each: condenses template indentation, keeps authored spaces and pre', async () => {
  // newline whitespace inside the row template is markup indentation — dropped from clones
  let el = h`<div><ul><li :each="x in items">
    <b :text="x"></b>
    <i :text="x"></i>
  </li></ul></div>`
  sprae(el, { items: [1] })
  await tick()
  is(el.querySelector('ul').innerHTML, `<li><b>1</b><i>1</i></li>`)

  // single authored space (no newline) between inline elements is content — kept
  let el2 = h`<div><ul><li :each="x in items"><b :text="x"></b> <i :text="x"></i></li></ul></div>`
  sprae(el2, { items: [1] })
  await tick()
  is(el2.querySelector('ul').innerHTML, `<li><b>1</b> <i>1</i></li>`)

  // pre master keeps its whitespace wholesale
  let el3 = h`<div><pre :each="x in items">
  <b :text="x"></b>
</pre></div>`
  sprae(el3, { items: [1] })
  await tick()
  is(el3.querySelector('pre').innerHTML, `\n  <b>1</b>\n`)
})

test('each: transient duplicate with new item recovers after retry', async () => {
  // splice creates [w, b, b, c] in one batch: the duplicate aborts the diff pass after w's row
  // was registered but before it was inserted — the retry must still clone + place w (#orphan)
  let el = h`<div><x :each="item in items" :text="item.id"></x></div>`
  let a = { id: 'a' }, b = { id: 'b' }, c = { id: 'c' }, w = { id: 'w' }
  let state = sprae(el, { items: [a, b, c] })
  await tick()
  is(el.innerHTML, `<x>a</x><x>b</x><x>c</x>`)

  state.items.splice(0, 1, w, b)
  await tick()

  state.items.splice(2, 1) // resolves to [w, b, c]
  await tick()
  is(el.innerHTML, `<x>w</x><x>b</x><x>c</x>`)
})

test('each: event modifier state is per-row', async () => {
  // rows 2+ activate via the master's prebound program — .once must keep own state per row,
  // and the first (scanned) row must behave identically to replayed ones
  let el = h`<div><x :each="item in items" :onx.once="e => log.push(item)"></x></div>`
  let state = sprae(el, { items: [1, 2, 3], log: [] })
  await tick()
  let [a, b, c] = el.children
  a.dispatchEvent(new window.Event('x'))
  a.dispatchEvent(new window.Event('x'))
  is(state.log, [1], 'once fires once on scanned row')
  c.dispatchEvent(new window.Event('x'))
  b.dispatchEvent(new window.Event('x'))
  b.dispatchEvent(new window.Event('x'))
  is(state.log, [1, 3, 2], 'each replayed row owns its once state')
})

test('each: nested item mutation updates bindings', async () => {
  let el = h`<p><x :each="item in items" :text="item.tags.join(' ')"></x></p>`
  let state = sprae(el, { items: [{ tags: [] }] })
  await tick()
  is(el.innerHTML, '<x></x>', 'empty nested array renders')
  state.items[0].tags.push('a')
  await tick()
  is(el.innerHTML, '<x>a</x>', 'push into empty nested array')
  state.items[0].tags.push('b')
  await tick()
  is(el.innerHTML, '<x>a b</x>')
})

test('each: nested :each over item array', async () => {
  let el = h`<p><y :each="item in items"><x :each="t in item.tags" :text="t"></x></y></p>`
  let state = sprae(el, { items: [{ tags: ['a'] }] })
  await tick()
  is(el.innerHTML, '<y><x>a</x></y>')
  state.items[0].tags.push('b')
  await tick()
  is(el.innerHTML, '<y><x>a</x><x>b</x></y>')
  state.items[0].tags.splice(0, 1)
  await tick()
  is(el.innerHTML, '<y><x>b</x></y>', 'splice on nested list')
})

test('each: null and missing item fields read safely', async () => {
  let el = h`<p><x :each="item in items" :text="item.x == null ? 'nil' : item.x"></x></p>`
  let state = sprae(el, { items: [{ x: null }, {}] })
  await tick()
  is(el.innerHTML, '<x>nil</x><x>nil</x>')
})

test('each: spread as the source', async () => {
  let el = h`<p><x :each="item in [...list, ...more]" :text="item"></x></p>`
  let state = sprae(el, { list: ['a', 'b'], more: ['z'] })
  await tick()
  is(el.innerHTML, '<x>a</x><x>b</x><x>z</x>')

  state.list = ['c']
  await tick()
  is(el.innerHTML, '<x>c</x><x>z</x>')
})
