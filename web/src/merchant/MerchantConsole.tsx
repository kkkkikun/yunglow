import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  findMerchantOrder,
  loadMerchantProducts,
  loadMerchantStats,
  MerchantApiError,
  merchantLogin,
  merchantLogout,
  updateMerchantProduct,
  type MerchantOrder,
  type MerchantProduct,
  type MerchantStats,
  type ProductChanges,
} from './api'
import { yuanToFen } from './money'
import './merchant.css'

type Section = 'overview' | 'catalog' | 'orders'
type ProductDraft = {
  name: string
  fabric: string
  skus: Array<{ sku_id: string; color_name: string; swatch_hex: string; price_yuan: string }>
  crafts: Array<{ craft_id: string; extra_yuan: string; enabled: boolean }>
}

const money = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })

function toDraft(product: MerchantProduct): ProductDraft {
  return {
    name: product.name,
    fabric: product.fabric,
    skus: product.skus.map((sku) => ({
      sku_id: sku.sku_id,
      color_name: sku.color_name,
      swatch_hex: sku.swatch_hex ?? '#808080',
      price_yuan: (sku.base_fen / 100).toFixed(2),
    })),
    crafts: product.crafts.map((craft) => ({
      craft_id: craft.craft_id,
      extra_yuan: (craft.extra_fen / 100).toFixed(2),
      enabled: craft.enabled,
    })),
  }
}

function errorMessage(error: unknown): string {
  if (!(error instanceof MerchantApiError)) return '请求失败，请检查网络后重试。'
  if (error.status === 401) return '商家会话已失效，请重新登录。'
  if (error.status === 403 || error.status === 404) return '当前账号无权查看该店铺数据。'
  if (error.status === 409 || error.code === 'VERSION_CONFLICT') {
    return '商品已被其他人修改。请重新读取最新版本后再保存。'
  }
  if (error.code === 'NOT_FOUND') return '没有找到这笔演示订单，请核对单号。'
  return '服务暂不可用，请稍后重试。'
}

function LoginPanel({
  onLogin,
}: {
  onLogin: (account: string, password: string) => Promise<void>
}) {
  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onLogin(account.trim(), password)
    } catch (reason) {
      setError(
        reason instanceof MerchantApiError && reason.status === 401
          ? '账号或密码不正确。'
          : errorMessage(reason),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="merchant-login-shell">
      <a className="merchant-back" href="/">
        返回暖绒体验
      </a>
      <section className="merchant-login-card">
        <div className="merchant-mark">Y</div>
        <p className="merchant-eyebrow">MERCHANT CONSOLE</p>
        <h1>商家工作台</h1>
        <p className="merchant-login-copy">登录后管理商品资料，并核对顾客的演示订单。</p>
        <form onSubmit={submit}>
          <label>
            商家账号
            <input
              autoComplete="username"
              required
              value={account}
              onChange={(event) => setAccount(event.target.value)}
            />
          </label>
          <label>
            登录密码
            <input
              autoComplete="current-password"
              required
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {error && (
            <p className="merchant-error" role="alert">
              {error}
            </p>
          )}
          <button className="merchant-primary" disabled={busy}>
            {busy ? '正在登录…' : '登录商家后台'}
          </button>
        </form>
        <small>商家登录与顾客体验使用独立会话。</small>
      </section>
    </main>
  )
}

export function MerchantConsole() {
  const [authenticated, setAuthenticated] = useState(false)
  const [checking, setChecking] = useState(true)
  const [busy, setBusy] = useState(false)
  const [section, setSection] = useState<Section>('overview')
  const [products, setProducts] = useState<MerchantProduct[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [draft, setDraft] = useState<ProductDraft | null>(null)
  const [stats, setStats] = useState<MerchantStats | null>(null)
  const [orderNo, setOrderNo] = useState('')
  const [order, setOrder] = useState<MerchantOrder | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const selectedProduct = useMemo(
    () => products.find((product) => product.product_id === selectedId) ?? null,
    [products, selectedId],
  )

  const refresh = useCallback(async () => {
    const [catalog, summary] = await Promise.all([loadMerchantProducts(), loadMerchantStats()])
    setProducts(catalog.items)
    setSelectedId((current) =>
      catalog.items.some((product) => product.product_id === current)
        ? current
        : (catalog.items[0]?.product_id ?? ''),
    )
    setStats(summary)
    setError('')
  }, [])

  useEffect(() => {
    let active = true
    void Promise.all([loadMerchantProducts(), loadMerchantStats()])
      .then(([catalog, summary]) => {
        if (!active) return
        setProducts(catalog.items)
        setSelectedId(catalog.items[0]?.product_id ?? '')
        setStats(summary)
        setAuthenticated(true)
      })
      .catch((reason: unknown) => {
        if (active && reason instanceof MerchantApiError && reason.status !== 401) {
          setError(errorMessage(reason))
        }
      })
      .finally(() => {
        if (active) setChecking(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    setDraft(selectedProduct ? toDraft(selectedProduct) : null)
  }, [selectedProduct])

  async function login(account: string, password: string) {
    await merchantLogin(account, password)
    await refresh()
    setAuthenticated(true)
  }

  async function logout() {
    setBusy(true)
    setError('')
    try {
      await merchantLogout()
    } finally {
      setAuthenticated(false)
      setProducts([])
      setStats(null)
      setOrder(null)
      setBusy(false)
    }
  }

  function updateDraft(mutator: (current: ProductDraft) => ProductDraft) {
    setDraft((current) => (current ? mutator(current) : current))
  }

  async function saveProduct() {
    if (!selectedProduct || !draft || busy) return
    const skus: NonNullable<ProductChanges['skus']> = []
    const crafts: NonNullable<ProductChanges['crafts']> = []
    for (const sku of draft.skus) {
      const baseFen = yuanToFen(sku.price_yuan)
      if (baseFen === null || !/^#[0-9a-fA-F]{6}$/.test(sku.swatch_hex)) {
        setError('价格请填写最多两位小数的非负金额，色卡请使用 #RRGGBB 格式。')
        return
      }
      skus.push({
        sku_id: sku.sku_id,
        color_name: sku.color_name.trim(),
        swatch_hex: sku.swatch_hex.toUpperCase(),
        base_fen: baseFen,
      })
    }
    for (const craft of draft.crafts) {
      const extraFen = yuanToFen(craft.extra_yuan)
      if (extraFen === null) {
        setError('工艺加价请填写最多两位小数的非负金额。')
        return
      }
      crafts.push({ craft_id: craft.craft_id, extra_fen: extraFen, enabled: craft.enabled })
    }

    setBusy(true)
    setError('')
    setNotice('')
    try {
      const updated = await updateMerchantProduct(
        selectedProduct.product_id,
        selectedProduct.version,
        {
          name: draft.name.trim(),
          fabric: draft.fabric.trim(),
          skus,
          crafts,
        },
      )
      setProducts((current) =>
        current.map((item) => (item.product_id === updated.product_id ? updated : item)),
      )
      setNotice(`已保存，商品版本更新为 v${updated.version}。`)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  async function searchOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!orderNo.trim()) return
    setBusy(true)
    setError('')
    setOrder(null)
    try {
      const result = await findMerchantOrder(orderNo.trim())
      setOrder(result)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  if (checking) {
    return (
      <main className="merchant-loading" role="status">
        正在读取商家工作台…
      </main>
    )
  }
  if (!authenticated) return <LoginPanel onLogin={login} />

  return (
    <main className="merchant-shell">
      <aside className="merchant-rail">
        <a className="merchant-brand" href="/" aria-label="返回暖绒">
          <span>Y</span>
          <span>
            <strong>暖绒</strong>
            <small>MERCHANT CONSOLE</small>
          </span>
        </a>
        <p className="merchant-rail-title">WORKSPACE</p>
        <nav className="merchant-rail-nav" aria-label="后台功能">
          {(
            [
              ['overview', '经营概览'],
              ['catalog', '商品与工艺'],
              ['orders', '演示订单核查'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              aria-current={section === id ? 'page' : undefined}
              onClick={() => setSection(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        <p className="merchant-rail-note">
          独立商家会话
          <br />
          数据按店铺隔离
        </p>
      </aside>
      <section className="merchant-content">
        <header className="merchant-header">
          <p>INDEPENDENT PC CONSOLE</p>
          <div className="merchant-header-actions">
            <span>
              <i />
              商家工作区
            </span>
            <button className="merchant-logout" disabled={busy} onClick={() => void logout()}>
              退出登录
            </button>
          </div>
        </header>
        <div className="merchant-page-heading">
          <div>
            <p className="merchant-eyebrow">STORE OPERATIONS</p>
            <h1>
              {section === 'overview'
                ? '经营概览'
                : section === 'catalog'
                  ? '商品与工艺'
                  : '演示订单核查'}
            </h1>
            <p>
              {section === 'orders'
                ? '输入顾客演示单号，核对下单时保存的不可变快照。'
                : '维护当前可选资料，查看店铺演示订单数据。'}
            </p>
          </div>
          <span className="merchant-private-note">独立商家会话 · 数据按店铺隔离</span>
        </div>
        {error && (
          <div className="merchant-alert" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="merchant-success" role="status">
            {notice}
          </div>
        )}
        <section className="merchant-metrics" aria-label="店铺统计">
          <article>
            <span>已发布商品</span>
            <strong>{stats?.published_count ?? '—'}</strong>
            <small>当前店铺</small>
          </article>
          <article>
            <span>演示订单</span>
            <strong>{stats?.demo_order_count ?? '—'}</strong>
            <small>历史累计</small>
          </article>
          <article>
            <span>演示订单金额</span>
            <strong>{money.format((stats?.demo_order_total_fen ?? 0) / 100)}</strong>
            <small>不代表真实成交</small>
          </article>
        </section>
        {section === 'overview' && (
          <section className="merchant-overview" aria-label="后台操作入口">
            <div>
              <p className="merchant-eyebrow">TODAY AT YOUR STORE</p>
              <h2>目录和订单已按店铺分开展示</h2>
              <p>商品修改只影响后续报价，已创建的演示订单保留原始快照。</p>
            </div>
            <div className="merchant-overview-actions">
              <button className="merchant-primary" onClick={() => setSection('catalog')}>
                管理商品
              </button>
              <button className="merchant-secondary" onClick={() => setSection('orders')}>
                核查演示订单
              </button>
            </div>
          </section>
        )}

        {section === 'catalog' && (
          <section className="merchant-workspace" aria-label="商品维护">
            <aside className="merchant-product-list">
              <div className="merchant-list-heading">
                <span>商品目录</span>
                <button onClick={() => void refresh()}>刷新</button>
              </div>
              {products.length === 0 && (
                <p className="merchant-muted">当前店铺没有可维护的商品。</p>
              )}
              {products.map((product) => (
                <button
                  className={`merchant-product-option${product.product_id === selectedId ? ' selected' : ''}`}
                  key={product.product_id}
                  onClick={() => {
                    setSelectedId(product.product_id)
                    setError('')
                    setNotice('')
                  }}
                >
                  <span className="merchant-product-dot" />
                  <span>
                    <strong>{product.name}</strong>
                    <small>
                      版本 v{product.version} · {product.skus.length} 个 SKU
                    </small>
                  </span>
                  <span className={`merchant-status status-${product.status}`}>
                    {product.status === 'published'
                      ? '已发布'
                      : product.status === 'draft'
                        ? '草稿'
                        : '已驳回'}
                  </span>
                </button>
              ))}
            </aside>
            {selectedProduct && draft ? (
              <section className="merchant-editor">
                <div className="merchant-editor-heading">
                  <div>
                    <p className="merchant-eyebrow">PRODUCT DETAIL</p>
                    <h2>商品资料</h2>
                  </div>
                  <span className="merchant-version">
                    当前版本 <strong>v{selectedProduct.version}</strong>
                  </span>
                </div>
                {selectedProduct.is_test_data && (
                  <p className="merchant-fixture">隔离测试商品</p>
                )}
                {!selectedProduct.authorized && (
                  <p className="merchant-alert">
                    该商品尚未完成授权审核，修改后仍不可供用户选购。
                  </p>
                )}
                <div className="merchant-field-grid">
                  <label>
                    款式名称
                    <input
                      value={draft.name}
                      onChange={(event) =>
                        updateDraft((current) => ({ ...current, name: event.target.value }))
                      }
                    />
                  </label>
                  <label>
                    面料
                    <input
                      value={draft.fabric}
                      onChange={(event) =>
                        updateDraft((current) => ({ ...current, fabric: event.target.value }))
                      }
                    />
                  </label>
                </div>
                <div className="merchant-subheading">
                  <h3>色卡与基础价</h3>
                  <span>价格按人民币填写，提交后转换为整数分</span>
                </div>
                <div className="merchant-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>颜色 / SKU</th>
                        <th>色卡</th>
                        <th>颜色名称</th>
                        <th>基础价（元）</th>
                        <th>库存</th>
                      </tr>
                    </thead>
                    <tbody>
                      {draft.skus.map((sku, index) => {
                        const source = selectedProduct.skus[index]
                        return (
                          <tr key={sku.sku_id}>
                            <td>
                              <strong>{sku.sku_id}</strong>
                              <small>{source?.size ?? '—'}</small>
                            </td>
                            <td>
                              <input
                                aria-label={`${sku.color_name} 色卡`}
                                className="merchant-color-input"
                                type="color"
                                value={sku.swatch_hex}
                                onChange={(event) =>
                                  updateDraft((current) => ({
                                    ...current,
                                    skus: current.skus.map((item) =>
                                      item.sku_id === sku.sku_id
                                        ? { ...item, swatch_hex: event.target.value }
                                        : item,
                                    ),
                                  }))
                                }
                              />
                            </td>
                            <td>
                              <input
                                aria-label={`${sku.color_name} 颜色名称`}
                                value={sku.color_name}
                                onChange={(event) =>
                                  updateDraft((current) => ({
                                    ...current,
                                    skus: current.skus.map((item) =>
                                      item.sku_id === sku.sku_id
                                        ? { ...item, color_name: event.target.value }
                                        : item,
                                    ),
                                  }))
                                }
                              />
                            </td>
                            <td>
                              <div className="merchant-price-input">
                                <span>¥</span>
                                <input
                                  aria-label={`${sku.color_name} 基础价`}
                                  inputMode="decimal"
                                  value={sku.price_yuan}
                                  onChange={(event) =>
                                    updateDraft((current) => ({
                                      ...current,
                                      skus: current.skus.map((item) =>
                                        item.sku_id === sku.sku_id
                                          ? { ...item, price_yuan: event.target.value }
                                          : item,
                                      ),
                                    }))
                                  }
                                />
                              </div>
                            </td>
                            <td>{source?.stock ?? '—'}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="merchant-subheading">
                  <h3>定制工艺</h3>
                  <span>启用状态影响后续可选项</span>
                </div>
                {draft.crafts.length ? (
                  <div className="merchant-craft-list">
                    {draft.crafts.map((craft) => (
                      <div className="merchant-craft-row" key={craft.craft_id}>
                        <div>
                          <strong>
                            {selectedProduct.crafts.find(
                              (item) => item.craft_id === craft.craft_id,
                            )?.name ?? craft.craft_id}
                          </strong>
                          <small>
                            {craft.craft_id} ·{' '}
                            {selectedProduct.crafts.find(
                              (item) => item.craft_id === craft.craft_id,
                            )?.position ?? '未标注位置'}
                          </small>
                        </div>
                        <label className="merchant-extra-price">
                          加价（元）
                          <input
                            inputMode="decimal"
                            value={craft.extra_yuan}
                            onChange={(event) =>
                              updateDraft((current) => ({
                                ...current,
                                crafts: current.crafts.map((item) =>
                                  item.craft_id === craft.craft_id
                                    ? { ...item, extra_yuan: event.target.value }
                                    : item,
                                ),
                              }))
                            }
                          />
                        </label>
                        <label className="merchant-switch">
                          <input
                            type="checkbox"
                            checked={craft.enabled}
                            onChange={(event) =>
                              updateDraft((current) => ({
                                ...current,
                                crafts: current.crafts.map((item) =>
                                  item.craft_id === craft.craft_id
                                    ? { ...item, enabled: event.target.checked }
                                    : item,
                                ),
                              }))
                            }
                          />
                          <span>{craft.enabled ? '已启用' : '已停用'}</span>
                        </label>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="merchant-muted">当前商品没有定制工艺。</p>
                )}
                <footer className="merchant-editor-footer">
                  <p>保存时将提交版本 v{selectedProduct.version}，冲突时需重新载入。</p>
                  <button
                    className="merchant-primary"
                    disabled={busy}
                    onClick={() => void saveProduct()}
                  >
                    {busy ? '正在保存…' : '保存商品资料'}
                  </button>
                </footer>
              </section>
            ) : (
              <section className="merchant-editor merchant-empty">
                <p>选择一个商品以查看详情。</p>
              </section>
            )}
          </section>
        )}

        {section === 'orders' && (
          <section className="merchant-orders" aria-label="订单查询">
            <div className="merchant-order-search">
              <div>
                <p className="merchant-eyebrow">ORDER LOOKUP</p>
                <h2>按演示单号核对快照</h2>
                <p>输入手机端展示的 DEMO 单号，可查看顾客确认时的商品与成交价。</p>
              </div>
              <form onSubmit={(event) => void searchOrder(event)}>
                <label className="sr-only" htmlFor="merchant-order-no">
                  演示订单号
                </label>
                <input
                  id="merchant-order-no"
                  placeholder="DEMO-…"
                  value={orderNo}
                  onChange={(event) => setOrderNo(event.target.value)}
                />
                <button className="merchant-primary" disabled={busy || !orderNo.trim()}>
                  {busy ? '查询中…' : '查询订单'}
                </button>
              </form>
            </div>
            {order && (
              <article className="merchant-order-card">
                <header>
                  <div>
                    <span className="merchant-demo-tag">演示订单</span>
                    <h3>{order.order_no}</h3>
                    <p>{new Date(order.created_at).toLocaleString('zh-CN')}</p>
                  </div>
                  <span className="merchant-order-status">
                    {order.status === 'demo_created' ? '已创建' : order.status}
                  </span>
                </header>
                <div className="merchant-order-content">
                  <div
                    className="merchant-order-swatch"
                    style={{
                      backgroundColor: /^#[0-9a-fA-F]{6}$/.test(order.snapshot.swatch_hex)
                        ? order.snapshot.swatch_hex
                        : '#e9e5dc',
                    }}
                  />
                  <div className="merchant-order-info">
                    <h4>{order.snapshot.name}</h4>
                    <p>
                      {order.snapshot.fabric} · {order.snapshot.color_name} ·{' '}
                      {order.snapshot.size}
                    </p>
                    <p>
                      {order.snapshot.craft_name ?? '不加工艺'}
                      {order.snapshot.position ? ` · ${order.snapshot.position}` : ''}
                    </p>
                    {order.snapshot.embroidery_text ? (
                      <p>
                        文字刺绣「{order.snapshot.embroidery_text}」
                        {order.snapshot.embroidery_position
                          ? ` · ${order.snapshot.embroidery_position === 'left_chest' ? '左胸' : '袖口'}`
                          : ''}
                      </p>
                    ) : null}
                    <small>订单商品版本 v{order.snapshot.product_version}</small>
                  </div>
                  <dl className="merchant-order-price">
                    <div>
                      <dt>商品价</dt>
                      <dd>{money.format(order.snapshot.base_fen / 100)}</dd>
                    </div>
                    <div>
                      <dt>工艺费</dt>
                      <dd>{money.format(order.snapshot.extra_fen / 100)}</dd>
                    </div>
                    <div className="total">
                      <dt>历史成交价</dt>
                      <dd>{money.format(order.snapshot.total_fen / 100)}</dd>
                    </div>
                  </dl>
                </div>
                <footer>演示订单，不触发真实支付 · 历史商品与价格为下单时快照</footer>
              </article>
            )}
          </section>
        )}
        <footer className="merchant-page-footer">
          暖绒商家工作台 <span>演示数据与真实成交分开统计</span>
        </footer>
      </section>
    </main>
  )
}
