import { axis, comparison, metrics, scenario, valueLabel, type Metric, type Point } from '../lib/benchmark';

function setup(chart: HTMLElement) {
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => chart.querySelector<T>(selector)!;
  const all = <T extends HTMLElement = HTMLElement>(selector: string) => [...chart.querySelectorAll<T>(selector)];
  const groups = all<HTMLFieldSetElement>('[data-series]').map((field) => ({
    field,
    points: JSON.parse(field.dataset.points!) as Point[],
    options: [...field.querySelectorAll('input')],
  }));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const table = get('.bench-data');
  const view = get<HTMLButtonElement>('[data-view]');
  const [back, next] = all<HTMLButtonElement>('[data-steppers] button');
  let group = groups[0];
  let metric: Metric = 'memory';
  let gib = false;
  let unit = '';
  let preview = -1;
  let current = -1;

  function animate(element: HTMLElement, frames: Keyframe[], duration: number) {
    if (reduced.matches || !chart.hasAttribute('data-ready')) return;
    element.getAnimations().filter((a) => a.id === 'bench').forEach((a) => a.cancel());
    element.animate(frames, { id: 'bench', duration, easing: 'cubic-bezier(.2,.75,.2,1)' });
  }

  function positionToggles() {
    for (const bar of all('.bench-tabs, .bench-metrics')) {
      const active = bar.querySelector<HTMLLabelElement>('label:has(:checked)')!;
      bar.style.setProperty('--x', active.offsetLeft + 'px');
      bar.style.setProperty('--w', active.offsetWidth + 'px');
    }
  }

  const selected = () => group.options.findIndex((input) => input.checked);
  const format = (v: number) => valueLabel(v, metric, gib);
  const caption = (p: Point) => group.field.dataset.series === 'extensions' ? `${p.extensions} extensions` : scenario(p);

  function show(index: number) {
    if (current === index) return;
    current = index;
    const { field, options, points } = group;
    const point = points[index];
    field.style.setProperty('--offset', `${index * 100}%`);
    options.forEach((input, i) => input.parentElement!.toggleAttribute('data-current', index === i));
    all('tbody tr').forEach((tr, i) => tr.toggleAttribute('data-current', i === index));
    back.disabled = index === 0;
    next.disabled = index === points.length - 1;
    const heading = get('[data-scenario]');
    heading.textContent = caption(point);
    const largest = Math.max(...point.values.map((m) => m?.[metric] ?? 0));
    all('[data-number]').forEach((number, i) => {
      const value = point.values[i]?.[metric];
      const label = value ? format(value) : 'Not tested';
      if (label !== number.textContent) {
        number.textContent = label;
        animate(number, [{ opacity: .45, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], 200);
      }
      number.toggleAttribute('data-missing', !value);
      number.nextElementSibling!.textContent = value ? unit : '';
      all('.bench-track i')[i].style.transform = `scaleX(${(value ?? 0) / largest})`;
    });
    get('[data-comparison]').textContent = comparison(point, metric);
    const runs = point.values.find(Boolean)!.runs;
    get('[data-detail]').textContent = runs === 1 ? 'Single run' : `Median of ${runs} runs`;
    const note = get('[data-note-text]');
    note.textContent = field.dataset.note!;
    if (field.dataset.series === 'scale') {
      const counts = point.values.flatMap((m, i) =>
        m?.overlap ? [`${i ? 'Node pi' : 'pi-rust'} ${m.overlap.toLocaleString('en-US')}`] : []
      );
      note.textContent = `Peak overlap from first request to final reply: ${counts.join(', ')}.`;
    }
    if (index === selected()) get('[data-announcement]').textContent = options[index].getAttribute('aria-label')!;
  }

  function select(index: number) {
    preview = -1;
    group.options[index].checked = true;
    show(index);
    get('[data-announcement]').textContent = group.options[index].getAttribute('aria-label')!;
  }

  function update() {
    const workload = get<HTMLInputElement>('[name=workload]:checked').value;
    group = groups.find(({ field }) => field.dataset.series === workload)!;
    const { field, points, options } = group;
    for (const g of groups) g.field.hidden = g !== group;
    metric = get<HTMLInputElement>('[name=metric]:checked').value as Metric;
    gib = ['sync', 'scale'].includes(workload) && metric === 'memory';
    unit = gib ? 'GiB' : metrics[metric].unit;
    const ticks = axis(points, metric, gib);
    const byExtension = workload === 'extensions';
    const subject = byExtension ? 'Extensions' : 'Sessions';
    field.style.setProperty('--column', `${100 / options.length}%`);
    const quantity = metric === 'memory' ? 'Batch peak' : metric === 'first' ? 'First request' : 'CPU per session';
    get('[data-axis-title]').textContent = `${subject} · ${quantity} (${unit})`;
    all('.bench-axis span').forEach((tick, i) => (tick.textContent = ticks.labels[i]));
    get('caption').textContent = metrics[metric].detail;
    get('thead th').textContent = subject;
    const tbody = get('tbody');
    tbody.replaceChildren();
    options.forEach((input, i) => {
      const point = points[i];
      const row = document.createElement('tr');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = Number(input.value).toLocaleString('en-US');
      row.insertCell().append(button);
      const bars = input.parentElement!.querySelectorAll('i');
      const labels = point.values.map((m, j) => {
        const text = m ? format(m[metric]) + ' ' + unit : 'Not tested';
        row.insertCell().textContent = text;
        bars[j].style.setProperty('--height', `${100 * (m?.[metric] ?? 0) / ticks.max}%`);
        return `${j ? 'Node pi' : 'pi-rust'}: ${text}`;
      });
      row.addEventListener('click', () => select(i));
      tbody.append(row);
      input.setAttribute('aria-label', `${caption(point)}. ${metrics[metric].title}. ${labels.join(', ')}`);
    });
    positionToggles();
    current = -1;
    select(selected());
  }

  function switchView() {
    const wasTable = !table.hidden;
    table.hidden = wasTable;
    get('.bench-visual').hidden = !wasTable;
    const name = wasTable ? 'Table' : 'Chart';
    view.setAttribute('aria-label', `Show ${name.toLowerCase()}`);
    view.title = view.getAttribute('aria-label')!;
    view.querySelector('span')!.textContent = name;
    view.toggleAttribute('data-table', !wasTable);
    animate(wasTable ? get('.bench-visual') : table, [{ opacity: 0 }, { opacity: 1 }], 220);
  }

  chart.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    if (input.name === 'metric' || input.name === 'workload') {
      update();
      if (input.name === 'workload') {
        group.field.querySelectorAll('i').forEach((bar) =>
          animate(bar, [{ transform: 'scaleY(.2)', opacity: .25 }, { transform: 'scaleY(1)' }], 320)
        );
      }
    } else select(selected());
  });
  for (const { field, options } of groups) {
    field.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse' && !event.buttons) return;
      const rect = field.getBoundingClientRect();
      const index = Math.floor(((event.clientX - rect.left) / rect.width) * options.length);
      if (!options[index]) return;
      if (event.pointerType === 'mouse' && !event.buttons) {
        preview = index;
        show(index);
      } else select(index);
    });
    field.addEventListener('pointerleave', () => {
      if (preview >= 0) show(selected());
      preview = -1;
    });
  }
  back.addEventListener('click', () => select(selected() - 1));
  next.addEventListener('click', () => select(selected() + 1));
  view.addEventListener('click', switchView);
  get('[data-export]').addEventListener('click', () => {
    const lines = ['workload,sessions,extensions,harness,runs,peak_MiB,first_request_s,cpu_per_session_s'];
    for (const point of group.points) {
      point.values.forEach((m, i) => {
        if (m) lines.push([group.field.dataset.series, point.sessions, point.extensions, i ? 'Node pi' : 'pi-rust', m.runs, m.memory, m.first, m.cpu].join(','));
      });
    }
    const link = document.createElement('a');
    link.download = `pi-rust-${group.field.dataset.series}.csv`;
    link.href = URL.createObjectURL(new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/csv' }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });

  all('.bench-toolbar, .bench-controls, [data-steppers]').forEach((el) => (el.hidden = false));
  update();
  new ResizeObserver(positionToggles).observe(chart);
  document.fonts.ready.then(() => {
    positionToggles();
    chart.setAttribute('data-ready', '');
  });
}

document.querySelectorAll<HTMLElement>('[data-explorer]').forEach(setup);
