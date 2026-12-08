// Region filter and strip adapted from zool-theme/src/pages/HomePage.tsx (MIT, luoleiorg).
import { useDailyCounters } from "@/app/history"
import { type MoneyPeriod, setMoneyPeriod, useCostBasis, useMoney } from "@/app/money"
import { Link, RESET_EVENT, navigate, usePathname } from "@/app/router"
import {
    adapter,
    getSpark,
    getTraffic,
    seedLive,
    useConnectionState,
    useStore,
    useVisibleNodes,
} from "@/app/store"
import type { RegionHoverChannel } from "@/components/GlobeCard"
import { RegionFlag } from "@/components/RegionFlag"
import { useBilling } from "@/components/billing"
import {
    GLOBE_PLACEABLE_KEY,
    Meter,
    NoData,
    PageFootnote,
    Spark,
    Status,
    Tile,
} from "@/components/ui"
import { onlineMonthlyCost } from "@/core/cost"
import {
    matchGroups,
    parseFilterQuery,
    regionCounts,
    resolveRegion,
    serializeFilterQuery,
} from "@/core/filter"
import { type IssueReason, SORT_KEYS, type SortKey, nodeIssues, sortNodes } from "@/core/fleet"
import {
    duration,
    formatBytes,
    formatClock,
    formatMoney,
    formatPercent,
    formatSpeed,
    formatUsage,
    ratio,
} from "@/core/format"
import { GLOBE_CODES } from "@/core/globe.manifest"
import { recentBuckets } from "@/core/live"
import type { NodeInfo, Snapshot } from "@/core/model"
import { regionName, stripFlag } from "@/core/region"
import { readStorage, writeStorage } from "@/core/storage"
import { dailyTraffic, hasDailyCounters, mergeHistoryTail, summariseFleetDay } from "@/core/summary"
import { revealTabScroll } from "@/core/tab-strip"
import { uiLabels } from "@/i18n"
import { Button, DropdownMenu, InputGroup, Table, Tabs, Tooltip } from "@cloudflare/kumo"
import { Page } from "@nezha-kumo/ui"
import {
    ArrowDownIcon,
    ArrowUpIcon,
    CaretDownIcon,
    MagnifyingGlassIcon,
    RowsIcon,
    SquaresFourIcon,
    XIcon,
} from "@phosphor-icons/react"
import {
    Component,
    type ReactNode,
    Suspense,
    lazy,
    memo,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react"
import { useTranslation } from "react-i18next"

const GlobeCard = lazy(() => import("@/components/GlobeCard"))

class GlobeBoundary extends Component<
    { onError: () => void; children: ReactNode },
    { failed: boolean }
> {
    state = { failed: false }
    static getDerivedStateFromError() {
        return { failed: true }
    }
    componentDidCatch() {
        this.props.onError()
    }
    render() {
        return this.state.failed ? null : this.props.children
    }
}

function readPreference<T>(key: string, fallback: T): T {
    try {
        return JSON.parse(readStorage(key) ?? "null") ?? fallback
    } catch {
        return fallback
    }
}

// Inline icons: 16px grid; the 1.1 stroke matches the weight of the text arrows.
const UP = "M5 13.5v-11M2 5.5l3-3 3 3"
const DOWN = "M11 2.5v11M8 10.5l3 3 3-3"
const QUOTA_ICONS = {
    unlimited: (
        <path d="M8 8C6.5 6 5.4 5 4 5a3 3 0 0 0 0 6c1.4 0 2.5-1 4-3s2.6-3 4-3a3 3 0 0 1 0 6c-1.4 0-2.5-1-4-3Z" />
    ),
    sum: <path d={UP + DOWN} />,
    // download faded: inbound is not counted
    out: (
        <>
            <path d={UP} />
            <path d={DOWN} className="quota-off" />
        </>
    ),
    // a bar over both directions: the larger one counts
    max: <path d="M5 14V5M2 8l3-3 3 3M11 5v9M8 11l3 3 3-3M2 2h12" />,
}

function QuotaFact({ node, text }: { node: NodeInfo; text: string }) {
    const { t } = useTranslation()
    const unlimited = node.trafficLimit === 0
    if (!unlimited && (node.trafficLimit < 0 || !node.trafficLimitTypeExplicit)) return text
    const label = unlimited ? text : t(`node.traffic.${node.trafficLimitType}`)
    return (
        <span className="quota-fact" title={label}>
            <svg
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.1}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
            >
                {QUOTA_ICONS[unlimited ? "unlimited" : node.trafficLimitType]}
            </svg>
            <span className="sr-only">{label}</span>
            {!unlimited && text}
        </span>
    )
}

function ServerFacts({ node, snap, showBilling }: RowProps) {
    const { t } = useTranslation()
    const billing = useBilling()
    const on = !!snap?.online
    const days = duration(snap?.uptime ?? 0)
    const expiry = billing.expiry(node)
    const facts: [string, ReactNode, string?][] = [
        [
            t("metric.network"),
            <>
                <span>↑ {on ? formatSpeed(snap!.netUp) : "—"}</span>
                <span>↓ {on ? formatSpeed(snap!.netDown) : "—"}</span>
            </>,
        ],
        [
            t("metric.traffic"),
            <>
                <span>↑ {formatBytes(snap?.totalUp ?? 0)}</span>
                <span>↓ {formatBytes(snap?.totalDown ?? 0)}</span>
            </>,
        ],
        [t("metric.uptime"), on ? t("unit.uptime", { ...days }) : "—"],
        [
            t("metric.load"),
            on
                ? [snap!.load1, snap!.load5, snap!.load15].map((v) => v.toFixed(2)).join(" / ")
                : "—",
        ],
    ]
    if (showBilling)
        facts.push(
            billing.showActual
                ? [t("metric.actualCost"), billing.actualPrice(node) || "—"]
                : [t("metric.price"), billing.price(node) || "—"],
            [t("metric.quota"), <QuotaFact node={node} text={billing.quota(node)} />],
            [t("metric.expiry"), expiry?.text || "—", expiry?.level],
            [t("node.bandwidth"), node.bandwidth || "—"],
        )
    return (
        <dl className="card-facts">
            {facts.map(([k, v, level]) => (
                <div key={k}>
                    <dt>{k}</dt>
                    <dd className="num" data-level={level}>
                        {v}
                    </dd>
                </div>
            ))}
        </dl>
    )
}

interface RowProps {
    node: NodeInfo
    snap?: Snapshot
    showBilling: boolean
    showRegions: boolean
    stale?: boolean
}

/** Card view: everything the list knows about a node, with nothing left behind an expander. */
const ServerCard = memo(function ServerCard({
    node,
    snap,
    showBilling,
    showRegions,
    stale,
}: RowProps) {
    const { t } = useTranslation()
    const memTotal = snap?.memTotal || node.memTotal
    const diskTotal = snap?.diskTotal || node.diskTotal
    const meta = [node.os, node.arch, ...node.groups].filter(Boolean).join(" · ")
    return (
        <article className="server-card" data-server={node.id} data-stale={stale ? "" : undefined}>
            <header className="card-head">
                <div className="min-w-0">
                    <Link className="card-name" href={adapter.nodePath(node.id)} title={node.name}>
                        <span className="card-name-text">
                            {showRegions && <RegionFlag code={node.region} className="mr-1.5" />}
                            <span>{stripFlag(node.name)}</span>
                        </span>
                    </Link>
                    <span className="card-meta muted" title={meta}>
                        {meta || "—"}
                    </span>
                </div>
                <Status snapshot={snap} />
            </header>
            <div className="card-meters">
                <Meter
                    label={t("metric.cpu")}
                    value={snap?.cpu ?? 0}
                    kind="cpu"
                    detail={node.cpuCores ? t("metric.cores", { count: node.cpuCores }) : undefined}
                />
                <Meter
                    label={t("metric.memory")}
                    value={ratio(snap?.memUsed ?? 0, memTotal)}
                    kind="memory"
                    detail={formatUsage(snap?.memUsed ?? 0, memTotal)}
                />
                <Meter
                    label={t("metric.disk")}
                    value={ratio(snap?.diskUsed ?? 0, diskTotal)}
                    kind="disk"
                    detail={formatUsage(snap?.diskUsed ?? 0, diskTotal)}
                />
            </div>
            <ServerFacts
                node={node}
                snap={snap}
                showBilling={showBilling}
                showRegions={showRegions}
            />
        </article>
    )
})

/** Compact view: one table row of the readings that matter at a glance. */
const ServerRow = memo(function ServerRow({ node, snap, showRegions, stale }: RowProps) {
    const { t } = useTranslation()
    return (
        <Table.Row className="server-row" data-server={node.id} data-stale={stale ? "" : undefined}>
            <Table.Cell className="server-name">
                <Link href={adapter.nodePath(node.id)} title={node.name}>
                    <span className="block truncate">
                        {showRegions && <RegionFlag code={node.region} className="mr-1.5" />}
                        {stripFlag(node.name)}
                    </span>
                </Link>
                <span className="muted truncate" title={`${node.os} · ${node.groups.join(" · ")}`}>
                    {node.os || node.groups.join(" · ")}
                </span>
            </Table.Cell>
            <Table.Cell className="server-status">
                <Status snapshot={snap} />
            </Table.Cell>
            <Table.Cell className="server-cpu">
                <Meter label={t("metric.cpu")} value={snap?.cpu ?? 0} kind="cpu" />
            </Table.Cell>
            <Table.Cell className="server-memory">
                <Meter
                    label={t("metric.memory")}
                    value={ratio(snap?.memUsed ?? 0, snap?.memTotal || node.memTotal)}
                    kind="memory"
                />
            </Table.Cell>
            <Table.Cell className="wide-cell">
                <Meter
                    label={t("metric.disk")}
                    value={ratio(snap?.diskUsed ?? 0, snap?.diskTotal || node.diskTotal)}
                    kind="disk"
                />
            </Table.Cell>
            <Table.Cell className="server-network">
                <span className="cell-label">{t("metric.network")}</span>
                <span className="net-rates num">
                    <span>↑ {snap?.online ? formatSpeed(snap.netUp) : "—"}</span>
                    <span>↓ {snap?.online ? formatSpeed(snap.netDown) : "—"}</span>
                </span>
            </Table.Cell>
        </Table.Row>
    )
})

type View = "cards" | "compact"

export function HomePage() {
    const { t, i18n } = useTranslation()
    const all = useVisibleNodes()
    const snapshots = useStore((s) => s.snapshots)
    const fed = useStore((s) => s.fed)
    const stale = useConnectionState() === "reconnecting"
    const lastUpdatedAt = useMemo(
        () => Object.values(snapshots).reduce((max, s) => (s.at > max ? s.at : max), 0),
        [snapshots],
    )
    const settings = useStore((s) => s.settings)
    const rates = useStore((s) => s.exchangeRates)
    const rateError = useStore((s) => s.exchangeRateError)
    const loggedIn = useStore((s) => s.session.loggedIn)
    const actual = useStore((s) => s.actualCosts)
    const showActual = useCostBasis() === "actual" && loggedIn
    const version = useStore((s) => s.liveVersion)
    const [query, setQuery] = useState("")
    const [searchOpen, setSearchOpen] = useState(false)
    const searchInputRef = useRef<HTMLInputElement>(null)
    // Group and region filters live in the address so a filtered view survives reload and sharing.
    const search = new URL(usePathname(), location.origin).search
    const parsedFilter = useMemo(() => parseFilterQuery(search), [search])
    const groups = useMemo(
        () => (settings.showGroups ? (parsedFilter.groups ?? []) : []),
        [parsedFilter.groups, settings.showGroups],
    )
    const rawRegion = parsedFilter.region ?? null
    // A picked group scopes the whole page, overview included.
    const nodes = useMemo(() => all.filter((n) => matchGroups(n, groups)), [all, groups])
    const listed = useMemo(
        () =>
            settings.showOffline
                ? nodes
                : nodes.filter((n) => snapshots[n.id]?.online || (!fed && !snapshots[n.id])),
        [nodes, snapshots, fed, settings.showOffline],
    )
    const regions = useMemo(() => regionCounts(listed), [listed])
    const offerRegions = settings.showRegions && regions.length > 1
    const pickedRegion = resolveRegion(rawRegion, regions, settings.showRegions)
    const [globeFailed, setGlobeFailed] = useState(false)
    const onGlobeError = useCallback(() => setGlobeFailed(true), [])
    const hasGlobe = useMemo(
        () =>
            !globeFailed &&
            settings.showOverview &&
            settings.showRegions &&
            regions.some(([code]) => GLOBE_CODES.has(code)),
        [globeFailed, settings.showOverview, settings.showRegions, regions],
    )
    // Judged on the whole fleet, which a later page load starts from, not on the current filter.
    const globePlaceable = useMemo(() => all.some((n) => GLOBE_CODES.has(n.region)), [all])
    useEffect(() => {
        if (all.length > 0) writeStorage(GLOBE_PLACEABLE_KEY, String(globePlaceable))
    }, [all.length, globePlaceable])
    const prevOnlineRef = useRef<Record<string, number>>({})
    const onlineByRegion = useMemo(() => {
        if (!hasGlobe) return prevOnlineRef.current
        const counts: Record<string, number> = {}
        for (const n of listed) {
            if (n.region && snapshots[n.id]?.online) {
                counts[n.region] = (counts[n.region] ?? 0) + 1
            }
        }
        const prev = prevOnlineRef.current
        const keys = Object.keys(counts)
        if (keys.length === Object.keys(prev).length && keys.every((k) => prev[k] === counts[k])) {
            return prev
        }
        prevOnlineRef.current = counts
        return counts
    }, [hasGlobe, listed, snapshots])
    const selectRegion = useCallback(
        (nextRegion: string | null) => {
            navigate(
                `/${serializeFilterQuery(search, {
                    groups,
                    region: nextRegion === "all" ? null : nextRegion,
                })}`,
                { replace: true },
            )
        },
        [search, groups],
    )
    const hoverChannel = useMemo<RegionHoverChannel>(() => {
        let current: string | null = null
        const listeners = new Set<() => void>()
        return {
            get: () => current,
            set: (next) => {
                if (current === next) return
                current = next
                listeners.forEach((fn) => fn())
            },
            subscribe: (fn) => {
                listeners.add(fn)
                return () => listeners.delete(fn)
            },
        }
    }, [])
    useEffect(() => {
        const active = hoverChannel.get()
        if (!offerRegions || (active && !regions.some(([code]) => code === active))) {
            hoverChannel.set(null)
        }
    }, [offerRegions, regions, hoverChannel])
    const regionTabsRef = useRef<HTMLDivElement>(null)
    const regionTabsShown = useRef(false)
    // Kumo scrolls a tab into view only when that tab is clicked; a pick from the globe or the
    // address must also bring the chosen tab out from under the strip's edge fade. Measure a frame
    // later: Kumo shows its scroll buttons after this commit, which narrows the strip.
    useEffect(() => {
        const frame = requestAnimationFrame(() => {
            const strip = regionTabsRef.current
            const list = strip?.querySelector<HTMLElement>(".kumo-tabs-list")
            const tab = list?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
            if (!strip || !list || !tab) {
                regionTabsShown.current = false
                return
            }
            const box = list.getBoundingClientRect()
            const r = tab.getBoundingClientRect()
            const offset = list.scrollLeft - box.left - list.clientLeft
            const button = strip.querySelector<HTMLElement>(
                '[data-kumo-part="overflow-control"]:not([aria-hidden="true"])',
            )
            const target = revealTabScroll({
                scrollLeft: list.scrollLeft,
                clientWidth: list.clientWidth,
                scrollWidth: list.scrollWidth,
                tabStart: r.left + offset,
                tabEnd: r.right + offset,
                fade: parseFloat(getComputedStyle(list).scrollPaddingLeft) || 0,
                button: button?.offsetWidth ?? 0,
                canScrollStart: list.hasAttribute("data-overflow-start"),
                canScrollEnd: list.hasAttribute("data-overflow-end"),
            })
            const smooth =
                regionTabsShown.current && !matchMedia("(prefers-reduced-motion: reduce)").matches
            regionTabsShown.current = true
            if (target !== null) {
                list.scrollTo({ left: target, behavior: smooth ? "smooth" : "auto" })
            }
        })
        return () => cancelAnimationFrame(frame)
    }, [pickedRegion, offerRegions])
    const [view, setView] = useState<View>(() =>
        readPreference<string>("nkt:view", "cards") === "compact" ? "compact" : "cards",
    )
    const [sort, setSort] = useState<SortKey>(() => {
        const v = readPreference<string>("nkt:sort", "default")
        return SORT_KEYS.includes(v as SortKey) ? (v as SortKey) : "default"
    })
    const [desc, setDesc] = useState(() => readPreference<boolean>("nkt:desc", false) === true)
    const [sortTipOpen, setSortTipOpen] = useState(false)
    const sortMenuOpen = useRef(false)
    const suppressSortTip = useRef(false)
    const money = useMoney()
    // Counters and live seeds cover every node, so switching groups refetches nothing.
    const daily = useDailyCounters(settings.showOverview ? all : [])
    useEffect(() => {
        if (!settings.showOverview) return
        const ctrl = new AbortController()
        void seedLive(all, ctrl.signal).catch(() => {})
        return () => ctrl.abort()
    }, [all.map((n) => n.id).join(), settings.showOverview])
    useEffect(() => {
        writeStorage("nkt:sort", JSON.stringify(sort))
        writeStorage("nkt:desc", JSON.stringify(desc))
        writeStorage("nkt:view", JSON.stringify(view))
    }, [sort, desc, view])
    useEffect(() => {
        if (!all.length || !rawRegion || pickedRegion === rawRegion) return
        navigate(`/${serializeFilterQuery(search, { groups, region: pickedRegion })}`, {
            replace: true,
        })
    }, [all.length, rawRegion, pickedRegion, search, groups])
    useEffect(() => {
        if (searchOpen) searchInputRef.current?.focus()
    }, [searchOpen])
    useEffect(() => {
        const clear = () => {
            setQuery("")
            setSearchOpen(false)
        }
        window.addEventListener(RESET_EVENT, clear)
        return () => window.removeEventListener(RESET_EVENT, clear)
    }, [])
    const online = nodes.filter((n) => snapshots[n.id]?.online).length
    const offline = nodes.length - online
    const issues = useMemo(
        () =>
            fed
                ? nodes
                      .flatMap((node) => {
                          const reasons = nodeIssues(node, snapshots[node.id], fed)
                          return reasons.length ? [{ node, reasons }] : []
                      })
                      .sort(
                          (a, b) =>
                              Number(b.reasons[0].kind === "offline") -
                              Number(a.reasons[0].kind === "offline"),
                      )
                : [],
        [nodes, snapshots, fed],
    )
    const attention = issues.filter((i) => i.reasons[0].kind !== "offline").length
    const bandwidth = nodes.reduce(
        (sum, n) =>
            sum + (snapshots[n.id]?.online ? snapshots[n.id].netUp + snapshots[n.id].netDown : 0),
        0,
    )
    const avgCpu = online
        ? nodes.reduce((sum, n) => sum + (snapshots[n.id]?.online ? snapshots[n.id].cpu : 0), 0) /
          online
        : 0
    // Fees are what the plans list; with actual costs picked, the private notes' amounts count.
    const cost = onlineMonthlyCost(
        nodes,
        snapshots,
        money.currency,
        rates?.rates,
        showActual ? (actual ?? undefined) : undefined,
    )
    const costValue =
        cost.amount !== null && !(showActual && !actual)
            ? formatMoney(
                  cost.amount * (money.period === "year" ? 12 : 1),
                  money.currency,
                  i18n.language,
              )
            : "—"
    const midnight = new Date().setHours(0, 0, 0, 0)
    const trafficPoints = useMemo(
        () =>
            daily &&
            Object.fromEntries(
                nodes.map((n) => [
                    n.id,
                    hasDailyCounters(daily[n.id], midnight)
                        ? mergeHistoryTail(daily[n.id], getTraffic(n.id), midnight)
                        : [],
                ]),
            ),
        [daily, nodes, version, midnight],
    )
    const { amount: traffic, included } = summariseFleetDay(
        nodes,
        snapshots,
        trafficPoints,
        midnight,
    )
    const sparks = useMemo(() => {
        const now = Date.now()
        const aggregate = (series: ReturnType<typeof recentBuckets>[], average = false) =>
            Array.from({ length: 30 }, (_, i) => {
                const values = series.flatMap((b) => (b[i].value === null ? [] : [b[i].value!]))
                return {
                    at: now - 15 * 60_000 + i * 30_000,
                    value: values.length
                        ? values.reduce((a, b) => a + b, 0) / (average ? values.length : 1)
                        : null,
                }
            })
        return {
            online: aggregate(
                nodes.map((n) => recentBuckets(getSpark(n.id), () => 1, 30, 15, now)),
            ),
            network: aggregate(
                nodes.map((n) =>
                    recentBuckets(getSpark(n.id), (p) => p.netUp + p.netDown, 30, 15, now),
                ),
            ),
            cpu: aggregate(
                nodes.map((n) => recentBuckets(getSpark(n.id), (p) => p.cpu, 30, 15, now)),
                true,
            ),
            traffic: aggregate(
                nodes.flatMap((n) => {
                    const points = trafficPoints?.[n.id]
                    if (!points?.length) return []
                    return [
                        recentBuckets(
                            dailyTraffic(points, midnight),
                            (p) => (p.totalUp ?? NaN) + (p.totalDown ?? NaN),
                            30,
                            15,
                            now,
                        ),
                    ]
                }),
            ),
        }
    }, [nodes, version, trafficPoints, midnight])
    const needle = query.toLowerCase()
    const hasFilter = Boolean(groups.length || pickedRegion || needle)
    const visible = sortNodes(
        listed.filter(
            (n) =>
                (!pickedRegion || n.region === pickedRegion) &&
                (!needle ||
                    `${n.name} ${n.os} ${n.region} ${n.groups.join(" ")}`
                        .toLowerCase()
                        .includes(needle)),
        ),
        snapshots,
        sort,
        desc,
    )
    const formatReason = (r: IssueReason) =>
        "percent" in r
            ? `${t(`metric.${r.kind}`)} ${r.percent}%`
            : "days" in r
              ? t(r.days ? "status.expiringInDays" : "status.expiringToday", { count: r.days })
              : t(`status.${r.kind === "quota" ? "quotaExceeded" : r.kind}`)
    const nodesSub = !fed ? (
        t("status.connecting")
    ) : !nodes.length ? (
        hasFilter ? (
            t("status.noNodes")
        ) : (
            "—"
        )
    ) : issues.length ? (
        <DropdownMenu>
            <DropdownMenu.Trigger>
                <button
                    type="button"
                    className="status-trigger"
                    data-level={offline ? "danger" : "warn"}
                >
                    <span>
                        {[
                            offline && t("status.someOffline", { count: offline }),
                            attention && t("status.attention", { count: attention }),
                        ]
                            .filter(Boolean)
                            .join(" · ")}
                    </span>
                    <CaretDownIcon size={12} />
                </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="start" className="attention-menu">
                {issues.map(({ node, reasons }) => (
                    <DropdownMenu.Item
                        key={node.id}
                        className="attention-item"
                        render={
                            <Link href={adapter.nodePath(node.id)}>
                                <span className="attention-name" title={node.name}>
                                    {stripFlag(node.name)}
                                </span>
                                <span
                                    className="attention-reason num"
                                    data-level={reasons[0].kind === "offline" ? "danger" : "warn"}
                                >
                                    {reasons.map(formatReason).join(" · ")}
                                </span>
                            </Link>
                        }
                    />
                ))}
            </DropdownMenu.Content>
        </DropdownMenu>
    ) : (
        t("status.allNormal")
    )
    const groupTitle =
        groups.length === 1 ? groups[0] || t("toolbar.ungrouped") : groups.join(" · ")
    const year = money.period === "year"
    const costLabel = showActual
        ? t(year ? "overview.actualCostYear" : "overview.actualCost")
        : t(year ? "overview.costYear" : "overview.cost")
    const costHint =
        cost.amount === null
            ? t(rates || rateError ? "overview.costUnavailable" : "overview.costLoading")
            : t("overview.costNodes", { count: cost.paid })
    return (
        <Page
            title={groups.length ? groupTitle : t("ui.overview")}
            eyebrow={groups.length ? t("toolbar.groups") : undefined}
            actions={
                settings.showCost && (
                    <DropdownMenu>
                        <DropdownMenu.Trigger>
                            <Button variant="secondary" className="cost-button" title={costHint}>
                                <span className="muted">{costLabel}</span>
                                <span className="num cost-value">{costValue}</span>
                                <CaretDownIcon size={14} />
                            </Button>
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Content align="end" className="min-w-40">
                            <DropdownMenu.Group>
                                <DropdownMenu.Label>{t("money.period")}</DropdownMenu.Label>
                                <DropdownMenu.RadioGroup
                                    value={money.period}
                                    onValueChange={(v: string) => setMoneyPeriod(v as MoneyPeriod)}
                                >
                                    {(["month", "year"] as const).map((p) => (
                                        <DropdownMenu.RadioItem key={p} value={p}>
                                            {t(`money.${p}`)}
                                            <DropdownMenu.RadioItemIndicator />
                                        </DropdownMenu.RadioItem>
                                    ))}
                                </DropdownMenu.RadioGroup>
                            </DropdownMenu.Group>
                        </DropdownMenu.Content>
                    </DropdownMenu>
                )
            }
        >
            {settings.showOverview && (
                <section
                    className="metric-grid"
                    data-has-globe={hasGlobe ? "true" : undefined}
                    aria-label={t("ui.overview")}
                >
                    <Tile
                        label={t("overview.nodes")}
                        value={
                            <span
                                className="status-number"
                                data-level={offline ? "danger" : "good"}
                            >
                                {fed ? online : "—"}
                                <span className="tile-denominator"> / {nodes.length}</span>
                            </span>
                        }
                        sub={nodesSub}
                    >
                        <Spark buckets={sparks.online} />
                    </Tile>
                    <Tile
                        label={t("overview.bandwidth")}
                        value={fed ? formatSpeed(bandwidth) : "—"}
                        sub={
                            stale
                                ? lastUpdatedAt
                                    ? `${t("status.reconnecting")} · ${formatClock(lastUpdatedAt, false, i18n.language)}`
                                    : t("status.reconnecting")
                                : t("node.rangeLive")
                        }
                    >
                        <Spark buckets={sparks.network} />
                    </Tile>
                    <Tile
                        label={t("ui.todayTraffic")}
                        value={traffic === null ? "—" : formatBytes(traffic)}
                        sub={
                            traffic === null
                                ? t("ui.dailyUnavailable")
                                : included < nodes.length
                                  ? t("ui.dailyIncluded", { count: included, total: nodes.length })
                                  : t("ui.sinceMidnight")
                        }
                    >
                        <Spark buckets={sparks.traffic} />
                    </Tile>
                    <Tile
                        label={t("ui.averageCpu")}
                        value={fed ? `${formatPercent(avgCpu)}%` : "—"}
                        sub={t("ui.onlineOnly")}
                    >
                        <Spark buckets={sparks.cpu} />
                    </Tile>
                    {hasGlobe && (
                        <GlobeBoundary onError={onGlobeError}>
                            <Suspense
                                fallback={
                                    <div
                                        className="globe-card"
                                        data-globe-placeholder=""
                                        aria-hidden="true"
                                    >
                                        <div className="globe-heading">
                                            <p className="tile-label">{t("overview.regions")}</p>
                                        </div>
                                    </div>
                                }
                            >
                                <GlobeCard
                                    regions={regions}
                                    onlineByRegion={onlineByRegion}
                                    fed={fed}
                                    pickedRegion={pickedRegion}
                                    hoverChannel={hoverChannel}
                                    interactive={offerRegions}
                                    onSelectRegion={selectRegion}
                                />
                            </Suspense>
                        </GlobeBoundary>
                    )}
                </section>
            )}
            <section className="servers-section" aria-label={t("ui.servers")}>
                <div
                    className="section-heading"
                    data-search-open={searchOpen || query.length > 0 ? "true" : undefined}
                >
                    <h2>
                        {t("ui.servers")}{" "}
                        <span className="muted font-normal num">{visible.length}</span>
                    </h2>
                    <div className="section-controls">
                        {searchOpen || query.length > 0 ? (
                            <InputGroup className="inline-search">
                                <InputGroup.Addon align="start">
                                    <MagnifyingGlassIcon size={16} />
                                </InputGroup.Addon>
                                <InputGroup.Input
                                    ref={searchInputRef}
                                    autoFocus
                                    aria-label={t("toolbar.search")}
                                    placeholder={t("toolbar.searchPlaceholder")}
                                    value={query}
                                    onChange={(e) => setQuery(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === "Escape") {
                                            e.preventDefault()
                                            setQuery("")
                                            setSearchOpen(false)
                                        }
                                    }}
                                />
                                <InputGroup.Addon align="end">
                                    <InputGroup.Button
                                        className="search-clear"
                                        shape="square"
                                        aria-label={t("toolbar.clear")}
                                        tooltip={t("toolbar.clear")}
                                        onClick={() => {
                                            setQuery("")
                                            setSearchOpen(false)
                                        }}
                                    >
                                        <XIcon size={14} />
                                    </InputGroup.Button>
                                </InputGroup.Addon>
                            </InputGroup>
                        ) : (
                            <Button
                                variant="secondary"
                                shape="square"
                                aria-label={t("toolbar.search")}
                                title={t("toolbar.search")}
                                onClick={() => setSearchOpen(true)}
                            >
                                <MagnifyingGlassIcon size={16} />
                            </Button>
                        )}
                        <DropdownMenu
                            onOpenChange={(open) => {
                                sortMenuOpen.current = open
                                suppressSortTip.current = true
                                setSortTipOpen(false)
                            }}
                        >
                            <Tooltip
                                content={`${t("toolbar.sort")}: ${t(`sort.${sort}`)} (${t(desc ? "toolbar.descending" : "toolbar.ascending")})`}
                                open={sortTipOpen}
                                onOpenChange={(open) => {
                                    if (open && suppressSortTip.current) return
                                    setSortTipOpen(open)
                                }}
                                className="cursor-pointer"
                                render={
                                    <DropdownMenu.Trigger>
                                        <Button
                                            variant="secondary"
                                            className="sort-button"
                                            aria-label={t("toolbar.sort")}
                                            onBlur={() => {
                                                suppressSortTip.current = false
                                            }}
                                            onPointerEnter={() => {
                                                if (!sortMenuOpen.current)
                                                    suppressSortTip.current = false
                                            }}
                                        >
                                            <span>{t(`sort.${sort}`)}</span>
                                            {desc ? (
                                                <ArrowDownIcon size={14} />
                                            ) : (
                                                <ArrowUpIcon size={14} />
                                            )}
                                        </Button>
                                    </DropdownMenu.Trigger>
                                }
                            />
                            <DropdownMenu.Content align="end" className="min-w-44">
                                <DropdownMenu.Group>
                                    <DropdownMenu.Label>{t("toolbar.sort")}</DropdownMenu.Label>
                                    <DropdownMenu.RadioGroup
                                        value={sort}
                                        onValueChange={(v: string) => setSort(v as SortKey)}
                                    >
                                        {SORT_KEYS.map((k) => (
                                            <DropdownMenu.RadioItem key={k} value={k}>
                                                {t(`sort.${k}`)}
                                                <DropdownMenu.RadioItemIndicator />
                                            </DropdownMenu.RadioItem>
                                        ))}
                                    </DropdownMenu.RadioGroup>
                                </DropdownMenu.Group>
                                <DropdownMenu.Separator />
                                <DropdownMenu.Group>
                                    <DropdownMenu.RadioGroup
                                        value={desc ? "desc" : "asc"}
                                        onValueChange={(v: string) => setDesc(v === "desc")}
                                    >
                                        {(["asc", "desc"] as const).map((d) => (
                                            <DropdownMenu.RadioItem key={d} value={d}>
                                                {t(
                                                    d === "desc"
                                                        ? "toolbar.descending"
                                                        : "toolbar.ascending",
                                                )}
                                                <DropdownMenu.RadioItemIndicator />
                                            </DropdownMenu.RadioItem>
                                        ))}
                                    </DropdownMenu.RadioGroup>
                                </DropdownMenu.Group>
                            </DropdownMenu.Content>
                        </DropdownMenu>
                        <div className="view-switch" role="group" aria-label={t("toolbar.view")}>
                            {(
                                [
                                    ["cards", <SquaresFourIcon size={16} />],
                                    ["compact", <RowsIcon size={16} />],
                                ] as const
                            ).map(([v, icon]) => (
                                <Button
                                    key={v}
                                    variant={view === v ? "secondary" : "ghost"}
                                    shape="square"
                                    aria-pressed={view === v}
                                    aria-label={t(`toolbar.${v}`)}
                                    title={t(`toolbar.${v}`)}
                                    onClick={() => setView(v)}
                                >
                                    {icon}
                                </Button>
                            ))}
                        </div>
                    </div>
                </div>
                {offerRegions && (
                    <div ref={regionTabsRef} aria-label={t("toolbar.regions")}>
                        <Tabs
                            variant="segmented"
                            className="region-tabs"
                            labels={uiLabels("tabs")}
                            value={pickedRegion ?? "all"}
                            onValueChange={selectRegion}
                            tabs={[
                                {
                                    value: "all",
                                    className: "region-tab",
                                    label: (
                                        <>
                                            <span>{t("toolbar.all")}</span>
                                            <span className="num muted">{listed.length}</span>
                                        </>
                                    ),
                                },
                                ...regions.map(([code, count]) => ({
                                    value: code,
                                    className: "region-tab",
                                    label: (
                                        <span
                                            className="region-tab-inner"
                                            title={regionName(code, i18n.language)}
                                            onPointerEnter={(e) => {
                                                if (e.pointerType === "mouse")
                                                    hoverChannel.set(code)
                                            }}
                                            onPointerLeave={(e) => {
                                                if (
                                                    e.pointerType === "mouse" &&
                                                    hoverChannel.get() === code
                                                ) {
                                                    hoverChannel.set(null)
                                                }
                                            }}
                                        >
                                            <RegionFlag code={code} />
                                            <span className="region-code">{code}</span>
                                            <span className="num muted">{count}</span>
                                        </span>
                                    ),
                                })),
                            ]}
                        />
                    </div>
                )}
                {!visible.length ? (
                    <NoData title={t(hasFilter ? "toolbar.empty" : "status.noNodes")} />
                ) : view === "cards" ? (
                    <div className="server-cards">
                        {visible.map((n) => (
                            <ServerCard
                                key={n.id}
                                node={n}
                                snap={snapshots[n.id]}
                                showBilling={settings.showBilling}
                                showRegions={settings.showRegions}
                                stale={stale}
                            />
                        ))}
                    </div>
                ) : (
                    <div className="server-list">
                        <Table className="fleet-table" layout="fixed">
                            <Table.Header variant="compact">
                                <Table.Row>
                                    <Table.Head className="server-name">
                                        {t("sort.name")}
                                    </Table.Head>
                                    <Table.Head className="server-status">
                                        {t("ui.status")}
                                    </Table.Head>
                                    <Table.Head>{t("metric.cpu")}</Table.Head>
                                    <Table.Head>{t("metric.memory")}</Table.Head>
                                    <Table.Head className="wide-cell">
                                        {t("metric.disk")}
                                    </Table.Head>
                                    <Table.Head className="server-network">
                                        {t("metric.network")}
                                    </Table.Head>
                                </Table.Row>
                            </Table.Header>
                            <Table.Body>
                                {visible.map((n) => (
                                    <ServerRow
                                        key={n.id}
                                        node={n}
                                        snap={snapshots[n.id]}
                                        showBilling={settings.showBilling}
                                        showRegions={settings.showRegions}
                                        stale={stale}
                                    />
                                ))}
                            </Table.Body>
                        </Table>
                    </div>
                )}
            </section>
            <PageFootnote />
        </Page>
    )
}
