function readTavernGalleryFilter(place) {
  let value
  try { value = JSON.parse(tavernPreferenceStorage('getItem', 'dsh-tavern-gallery-' + place)) } catch {}
  return {
    filter: typeof value?.filter === 'string' && /^(?:\*|favorites|group:.*)$/.test(value.filter) ? value.filter : '*',
    query: typeof value?.query === 'string' ? value.query : '',
    tags: Array.isArray(value?.tags) ? value.tags.filter(tag => typeof tag === 'string' && tag) : [],
    match: ['all','none'].includes(value?.match) ? value.match : 'any',
    gallery: value?.gallery !== false
  }
}

function filterOrganizedCards(cards, filter, query, tags = [], match = 'any') {
  const needle = query.trim().toLocaleLowerCase();
  return cards.filter(card => (!needle || (card.name + ' ' + card.path).toLocaleLowerCase().includes(needle))
    && (!tags.length || (match === 'all' ? tags.every(tag => card.tags?.includes(tag))
      : tags.some(tag => card.tags?.includes(tag)) === (match !== 'none')))
    && (filter === '*' || (filter === 'favorites' ? card.starred : (card.group || '') === filter.slice(6))));
}

function useCardOrganization(cards, busy, refresh, onError, batch, place = 'library') {
  const askConfirm = useTavernConfirm('card-organization');
  const h = React.createElement;
  const [groups, setGroups] = React.useState([]);
  const [initial] = React.useState(() => readTavernGalleryFilter(place));
  const [query, setQuery] = React.useState(initial.query);
  const [filter, setFilter] = React.useState(initial.filter);
  const [tags, setTags] = React.useState(initial.tags);
  const [match, setMatch] = React.useState(initial.match);
  const [gallery, setGallery] = React.useState(initial.gallery);
  const available = React.useMemo(() => [...new Set(cards.flatMap(card => card.tags || []))].sort((a,b) => a.localeCompare(b,'zh-CN')), [cards]);
  React.useEffect(() => {
    if (cards.length && !cards.some(card => card.readError)) setTags(active => active.some(tag => !available.includes(tag)) ? active.filter(tag => available.includes(tag)) : active);
  }, [available]);
  React.useEffect(() => {
    tavernPreferenceStorage('setItem', 'dsh-tavern-gallery-' + place, JSON.stringify({filter, query, tags, match, gallery}));
  }, [filter, query, tags, match, gallery, place]);
  const [managing, setManaging] = React.useState(false);
  const [addingGroup, setAddingGroup] = React.useState(null);
  const [addQuery, setAddQuery] = React.useState('');
  const [addPaths, setAddPaths] = React.useState([]);
  const [addError, setAddError] = React.useState('');
  const manager = React.useRef(null);
  const [saving, setSaving] = React.useState(false);
  const running = React.useRef(false);
  React.useEffect(function () {
    let active = true;
    rpc('getCardOrganization', {}).then(result => {
      if (!active) return;
      setGroups(result.groups || []);
      setFilter(previous => previous !== '*' && previous !== 'favorites' && previous !== 'group:' && !(result.groups || []).includes(previous.slice(6)) ? '*' : previous);
    }, error => { if (active) onError(String(error.message || error)); });
    return () => { active = false; };
  }, [cards]);
  async function change(input) {
    if (running.current || busy) return;
    running.current = true; setSaving(true);
    try {
      const result = await rpc('organizeCards', input);
      setGroups(result.groups || []);
      await refresh();
      notifyTavernDataChanged(['cards'], 'card-organization');
    } finally { running.current = false; setSaving(false); }
  }
  function submit(input) { void change(input).catch(error => onError(String(error.message || error))); }
  async function nameGroup(group) {
    await askTavernText({ title: group !== undefined ? '重命名分组' : '创建分组', maxLength: 80,
      initialValue: group || '',
      onSubmit: async name => {
        await change({ action: group !== undefined ? 'rename' : 'create', group, name });
        setFilter('group:' + name);
      }
    });
  }
  const disabled = busy || saving;
  const visible = filterOrganizedCards(cards, filter, query, tags, match);
  const active = query || filter !== '*' || tags.length;
  function resetFilters() { setQuery(''); setTags([]); setFilter('*'); setMatch('any'); }
  function tagPicker() {
    if (!available.length && !tags.length) return null;
    const labels = {any:'满足任一', all:'同时满足', none:'排除所选'};
    return h('details', {className:'dsh-tag-picker'},
      h('summary', null, tags.length ? labels[match] + ' · ' + tags.join('、') : '筛选标签'),
      h('div',{className:'dsh-tag-options'},
        h('select', {'aria-label':'标签匹配方式',value:match,onChange:e=>setMatch(e.target.value)},
          ...Object.entries(labels).map(([value,label])=>h('option',{key:value,value},label))),
        ...available.map(tag => h('button',{type:'button',key:tag,'aria-pressed':tags.includes(tag),
          onClick:()=>setTags(prev=>prev.includes(tag)?prev.filter(t=>t!==tag):[...prev,tag])},tag))));
  }
  function options() {
    return [h('option', { key: '', value: 'group:' }, '未分组'), ...groups.map(group => h('option', { key: group, value: 'group:' + group }, group))];
  }
  function toolbar() {
    const choices = [{ value: '*', label: '全部' }, { value: 'favorites', label: '收藏' },
      { value: 'group:', label: '未分组' }, ...groups.map(group => ({ value: 'group:' + group, label: group }))];
    const selected = choices.find(choice => choice.value === filter)?.label || '全部';
    return h(React.Fragment, null,
      h('div', { className: 'dsh-tavern-card-organization' },
        h(TavernDetailsMenu,{className:'dsh-tavern-group-picker',title:'选择分组：'+selected,label:h(React.Fragment,null,h('span',null,selected),h('span',{'aria-hidden':true},'⌄')),menuClass:'dsh-tavern-group-menu'},
            h('div', { className: 'dsh-tavern-group-options' }, choices.map(choice => h('button', {
              key: choice.value, type: 'button', 'aria-pressed': filter === choice.value,
              onClick: () => { setFilter(choice.value); }
            }, h('span', { 'aria-hidden': true }, filter === choice.value ? '✓' : ''), choice.label))),
            h('div', { className: 'dsh-tavern-group-menu-footer' },
              h('button', { type: 'button', disabled, onClick: () => { void nameGroup(); } }, '＋ 创建分组'),
              h('button', { type: 'button', onClick: () => { setManaging(true); } }, '管理分组'))),
        h('input', { className: 'dsh-tavern-library-search', value: query, placeholder: '搜索人物卡', 'aria-label': '搜索人物卡', onChange: event => setQuery(event.target.value) })),
      h('div',{className:'dsh-gallery-tools'},
        tagPicker(),
        h('span',{role:'status'}, visible.length+' / '+cards.length+' 张'),
        active ? h('button',{type:'button',className:'dsh-tavern-btn',onClick:resetFilters},'清空筛选') : null,
        h('button',{type:'button',className:'dsh-tavern-btn','aria-pressed':gallery,'aria-label':'画廊视图',onClick:()=>setGallery(!gallery)},gallery?'切为列表':'切为画廊')),
      batch.managing ? h('div', { className: 'dsh-tavern-card-batch-panel' }, batch.toolbar(visible),
        h('select', { value: '', disabled: disabled || !batch.paths.length, 'aria-label': '移动所选人物卡到分组', onChange: event => {
          submit({ action: 'cards', paths: batch.paths, group: event.target.value.slice(6) });
        } }, h('option', { value: '', disabled: true }, '移动所选到…'), options())) : null,
      managing ? h('dialog', { className: 'dsh-tavern-group-manager', 'aria-label': '管理分组',
        ref: element => { manager.current = element; if (element && !element.open) element.showModal(); },
        onCancel: event => { event.preventDefault(); if (!disabled && !running.current) setManaging(false); }, onClick: event => { if (event.target === event.currentTarget && !disabled && !running.current) setManaging(false); }
      }, h('div', { className: 'dsh-tavern-group-manager-content' },
        h('div', { className: 'dsh-tavern-group-manager-head' }, h('h3', null, '管理分组'),
          h('button', { className: 'dsh-tavern-btn', disabled, onClick: () => { if (!disabled && !running.current) setManaging(false); } }, '关闭')),
        groups.length ? groups.map(group => h('div', { key: group, className: 'dsh-tavern-group-manager-row' },
          h('span', null, group),
          h('button', { className: 'dsh-tavern-btn', disabled, 'aria-label': '重命名分组：' + group, onClick: () => nameGroup(group) }, '重命名'),
          h('button', { className: 'dsh-tavern-btn', disabled, 'aria-label': '删除分组：' + group, onClick: async () => {
            if (await askConfirm('删除分组“' + group + '”？卡片会回到未分组。')) submit({ action: 'delete', group });
          } }, '删除'))) : h('p', { className: 'dsh-tavern-question-sub' }, '还没有自定义分组'),
        h('div', { className: 'dsh-tavern-group-manager-footer' },
          h('button', { className: 'dsh-tavern-btn', disabled, onClick: () => nameGroup() }, '＋ 创建分组'),
          h('button', { className: 'dsh-tavern-btn', disabled, onClick: () => { setManaging(false); batch.begin(); } }, '批量整理人物卡')))) : null);
  }
  function addCardsFooter() {
    if (!filter.startsWith('group:') || !groups.includes(filter.slice(6)) || batch.managing) return null;
    const candidates = filterOrganizedCards(cards, 'group:', addQuery);
    return h(React.Fragment, null,
      h('button', { className: 'dsh-tavern-group-add', type: 'button', disabled,
        onClick: () => { setAddingGroup(filter.slice(6)); setAddQuery(''); setAddPaths([]); setAddError(''); }
      }, '＋ 添加人物卡'),
      addingGroup !== null ? h('dialog', { className: 'dsh-tavern-group-manager', 'aria-label': '添加人物卡到分组',
        ref: element => { if (element && !element.open) element.showModal(); },
        onCancel: event => { event.preventDefault(); if (!disabled && !running.current) setAddingGroup(null); }
      }, h('div', { className: 'dsh-tavern-group-manager-content' },
        h('div', { className: 'dsh-tavern-group-manager-head' }, h('h3', null, '添加到「' + addingGroup + '」'),
          h('button', { className: 'dsh-tavern-btn', disabled, onClick: () => { if (!disabled && !running.current) setAddingGroup(null); } }, '取消')),
        h('input', { className: 'dsh-tavern-library-search', value: addQuery, placeholder: '搜索人物卡', 'aria-label': '搜索可添加的人物卡', onChange: event => setAddQuery(event.target.value) }),
        h('div', { className: 'dsh-tavern-group-add-list' }, candidates.length ? candidates.map(card => h('label', { key: card.path },
          h('input', { type: 'checkbox', disabled, checked: addPaths.includes(card.path), onChange: event => {
            const checked = event.target.checked;
            setAddPaths(previous => checked ? [...previous, card.path] : previous.filter(path => path !== card.path));
          } }),
          h('span', null, card.name, h('small', null, card.group ? '来自「' + card.group + '」' : '未分组'))
        )) : h('p', { className: 'dsh-tavern-question-sub' }, '没有可添加的人物卡')),
        addError ? h('div', { role: 'alert', className: 'dsh-tavern-dock-error' }, addError) : null,
        h('div', { className: 'dsh-tavern-group-manager-footer' },
          h('button', { className: 'dsh-tavern-btn', disabled: disabled || !addPaths.length, onClick: async () => {
            try { await change({ action: 'cards', paths: addPaths, group: addingGroup }); setAddingGroup(null); setQuery(''); }
            catch (error) { setAddError(String(error.message || error)); }
          } }, saving ? '添加中…' : '添加' + (addPaths.length ? '（' + addPaths.length + '）' : '')))
      )) : null);
  }
  function rowMenu(card) {
    return h(TavernDetailsMenu,{className:'dsh-tavern-card-row-menu',title:'选择分组：'+card.name,label:'⋯',menuClass:'dsh-tavern-card-row-popup'},
        h('div', { className: 'dsh-tavern-card-row-menu-title' }, '移到分组'),
        ['', ...groups].map(group => h('button', { key: group, type: 'button', disabled,
          'aria-pressed': (card.group || '') === group,
          onClick: () => {
            submit({ action: 'cards', paths: [card.path], group });
          }
        }, h('span', { 'aria-hidden': true }, (card.group || '') === group ? '✓' : ''), group || '未分组')));
  }
  function detailSettings(card) {
    if (!card) return null;
    return h('div', { className: 'dsh-tavern-card-detail-organization' },
      h('button', { className: 'dsh-tavern-btn', disabled, 'aria-pressed': Boolean(card.starred),
        onClick: () => submit({ action: 'cards', paths: [card.path], starred: !card.starred }) }, card.starred ? '★ 已收藏' : '☆ 收藏'),
      h('label', null, '所属分组', h('select', { value: 'group:' + (card.group || ''), disabled, 'aria-label': '所属分组',
        onChange: event => submit({ action: 'cards', paths: [card.path], group: event.target.value.slice(6) }) }, options())),
      h('button', { className: 'dsh-tavern-btn', disabled, onClick: () => nameGroup() }, '创建分组'));
  }
  function groupControls(card) {
    return h('label',{className:'dsh-tavern-card-group-control'},'所属分组',h('select',{'aria-label':'所属分组：'+card.name,value:'group:'+(card.group||''),disabled,onChange:event=>submit({action:'cards',paths:[card.path],group:event.target.value.slice(6)})},options()));
  }
  function rowTools(card,config={}) { return h(React.Fragment,null,h("button",{type:"button",className:"dsh-tavern-btn",disabled,"aria-label":(card.starred?"取消收藏：":"收藏：")+card.name,"aria-pressed":Boolean(card.starred),onClick:()=>submit({action:"cards",paths:[card.path],starred:!card.starred})},card.starred?"★":"☆"),config.favoritesOnly||config.omitMenu?null:rowMenu(card)); }
  return { visible, gallery, toolbar, rowTools, rowMenu, groupControls, detailSettings, addCardsFooter, renderCards: render => visible.map(render) };
}
