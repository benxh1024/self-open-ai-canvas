import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useParams, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Popconfirm } from "antd";
import { Archive, ArchiveRestore, ArrowLeft, ArrowRight, BookHeart, BookOpen, Heart, Library, PencilLine, Plus, Search, Trash2, UsersRound } from "lucide-react";
import { WorkspacePage } from "@/components/layout/workspace-page";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { useUserStore } from "@/stores/use-user-store";
import { deleteBook, listBooks, updateBook, type BookCard, type OrganizeBook } from "@/services/api/picture-books";
import { RoleLibrary } from "./roles";
import { NewBook } from "./composer";
import { remainingTime, stageNames } from "./presentation";
import { BookReader } from "./reader";
import { BookEditor } from "./editor";
import "./books.css";

const filters = ["全部", "制作中", "待确认", "草稿", "已成书", "收藏", "已归档"] as const;
type Filter = (typeof filters)[number];

function category(book: BookCard): Filter {
    if (book.busy) return "制作中";
    if (book.publishedHold) return "待确认";
    if (book.stage === "draft") return "草稿";
    if (book.stage === "ready" && !book.dirty) return "已成书";
    return "待确认";
}
function matchesFilter(book: BookCard, filter: Filter) {
    if (filter === "已归档") return book.archived;
    if (book.archived) return false;
    if (filter === "收藏") return book.favorite;
    return filter === "全部" || category(book) === filter;
}

function bookStatus(book: BookCard) {
    if (book.publishedHold && !book.busy) return "成书有适龄提示";
    if (book.stage === "ready" && book.dirty) return "修改待入库";
    if (book.stage === "ready") return "第 " + book.version + " 版";
    if (book.work?.combined) return stageNames[book.stage] + " · " + book.work.done + " / " + book.work.total + " 项";
    if (book.stage === "drawing" && book.completed === book.count + 1) return "正在重画";
    if (book.stage === "drawing" || book.stage === "checking") return [(book.stage === "drawing" ? "插画 " : "检查 ") + book.completed + " / " + (book.count + 1), remainingTime(book.work)].filter(Boolean).join(" · ");
    if (book.stage === "narrating" && book.work) return "配音 " + book.work.done + " / " + book.work.total + " 段";
    return stageNames[book.stage];
}

function BookNavigation() {
    return (
        <header className="pb-row pb-navigation">
            <NavLink end className="pb-home" to="/picture-books">
                <span>
                    <BookHeart aria-hidden />
                </span>
                绘本工作台
            </NavLink>
            <nav className="pb-tabs" aria-label="绘本导航">
                <NavLink end className="pb-roles-link" to="/picture-books/roles">
                    <UsersRound aria-hidden />
                    我的角色
                </NavLink>
                <NavLink end className="pb-shelf-link" to="/picture-books/shelf">
                    <Library aria-hidden />
                    绘本书架
                </NavLink>
            </nav>
        </header>
    );
}

function BookLibrary({ user, shelf, family }: { user: string; shelf: boolean; family: boolean }) {
    const [query, setQuery] = useState("");
    const [filter, setFilter] = useState<Filter>("全部");
    const [notice, setNotice] = useState("");
    const [finished, setFinished] = useState<{ id: string; revision: number; status: string; read: boolean }[]>([]);
    const previous = useRef<BookCard[]>([]);
    const client = useQueryClient();
    const books = useQuery({ queryKey: ["picture-books", user, "list", shelf, family], queryFn: ({ signal }) => listBooks(shelf, signal, family), refetchInterval: (q) => (q.state.data?.some((b) => b.busy) ? 4000 : false) });
    useEffect(() => {
        if (!books.data) return;
        const ended = books.data.flatMap((book) => {
            const old = previous.current.find((b) => b.id === book.id && b.busy);
            if (!old || book.busy || book.archived) return [];
            const read = category(book) === "已成书" && book.version > old.version;
            let status = bookStatus(book);
            if (read) status = "已成书";
            else if (!book.publishedHold && book.stage !== "failed") {
                if (old.stage === "narrating") status = "配音制作完成";
                else if (old.stage === "checking") status = "图文检查完成";
                else if (old.stage === "rewriting") status = "有新的改写建议";
                else if (old.stage === "drawing" && old.completed === old.count + 1) status = "重画完成";
            }
            return [{ id: book.id, revision: book.revision, read, status }];
        });
        if (ended.length) setFinished(ended);
        previous.current = books.data;
    }, [books.data]);
    const organize = useMutation({
        mutationFn: async ({ book, action }: { book: BookCard; action: OrganizeBook | "delete" }) => {
            if (action === "delete") {
                await deleteBook(book.id);
                return;
            }
            await updateBook(book.id, { revision: book.revision, action });
        },
        onSettled: (_, __, { book }) => Promise.all([client.invalidateQueries({ queryKey: ["picture-books", user, "list"] }), client.invalidateQueries({ queryKey: ["picture-books", user, "draft", book.id] })]),
        onSuccess: (_, { action, book }) =>
            setNotice(
                "《" +
                    book.title +
                    "》" +
                    { select: "已加入亲子书架", unselect: "已移出亲子书架", favorite: "已收藏", unfavorite: "已取消收藏", archive: book.family ? "已归档并移出亲子书架" : "已移到「已归档」", unarchive: "已移回「全部」", delete: "草稿已删除" }[action],
            ),
    });
    const items = books.data ?? [];
    const active = items.find((b) => b.busy && !b.archived) ?? items.find((b) => !b.archived && category(b) !== "已成书");
    const matches = items.filter((b) => matchesFilter(b, filter) && b.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
    const groups: readonly Filter[] = shelf ? ["全部", "收藏", "已归档"] : filters;
    const recent = shelf ? items.filter((b) => !b.archived && !b.publishedHold && b.progress && !b.progress.finished && b.progress.page > 0).sort((a, b) => Date.parse(b.progress!.readAt) - Date.parse(a.progress!.readAt))[0] : undefined;
    const readPath = (id: string) => "/picture-books/" + id + "/read" + (family ? "?family=1" : "");
    const heading = family ? "亲子书架" : shelf ? "绘本书架" : "我的绘本";
    return (
        <>
            {family && (
                <header className="pb-row">
                    <span>
                        <BookHeart />
                        亲子共读
                    </span>
                    <Link to="/picture-books/shelf">
                        <ArrowLeft />
                        家长选书
                    </Link>
                </header>
            )}
            {shelf && !family && (
                <section className="pb-curate">
                    <div>
                        <h2>今晚一起读什么？</h2>
                        <p>选入后，亲子书架只展示你选好的版本。归档或更新后需重新选入。</p>
                    </div>
                    <Link to="/picture-books/shelf?family=1">
                        <BookHeart />
                        亲子书架 · {items.filter((b) => b.family).length}
                        <ArrowRight />
                    </Link>
                </section>
            )}
            {recent && (
                <Link className="pb-resume" to={readPath(recent.id)}>
                    <span>接着读</span>
                    <strong>{recent.title}</strong>
                    <small>第 {recent.progress!.page} 页</small>
                    <ArrowRight />
                </Link>
            )}
            {!shelf &&
                finished.map((entry) => {
                    const book = items.find((b) => b.id === entry.id && b.revision === entry.revision);
                    if (!book) return null;
                    const ready = entry.read;
                    return (
                        <div role="status" key={book.id}>
                            <Link className="pb-resume" to={"/picture-books/" + book.id + (ready ? "/read" : "")}>
                                <strong>
                                    《{book.title}》{entry.status}
                                </strong>
                                <span>{ready ? "一起读" : book.stage === "sample" ? "看样张" : "查看书稿"}</span>
                                <ArrowRight />
                            </Link>
                        </div>
                    );
                })}
            {!shelf && active && !finished.some((b) => b.id === active.id && b.revision === active.revision) && (
                <Link className="pb-resume" to={"/picture-books/" + active.id}>
                    <span>{active.busy ? "查看进度" : "接着做"}</span>
                    <strong>{active.title}</strong>
                    <small>{bookStatus(active)}</small>
                    <ArrowRight />
                </Link>
            )}
            {!shelf && <NewBook user={user} />}
            <section className="pb-library" aria-label={heading}>
                <div className="pb-row">
                    <div className="pb-options">
                        <h2>{heading}</h2>
                        {shelf && !family && (
                            <Link to="/picture-books">
                                <Plus />
                                做绘本
                            </Link>
                        )}
                    </div>
                    {!family && !!items.length && <Input prefix={<Search aria-hidden size={16} />} allowClear placeholder="查找书名" aria-label="查找书名" value={query} onChange={(e) => setQuery(e.target.value)} />}
                </div>
                {!family && !!items.length && (
                    <div className="pb-filters" role="group" aria-label="筛选绘本">
                        {groups.map((name) => (
                            <button key={name} aria-pressed={name === filter} onClick={() => setFilter(name)}>
                                {name}
                                <span>{items.filter((b) => matchesFilter(b, name)).length}</span>
                            </button>
                        ))}
                    </div>
                )}
                {notice && (
                    <div role="status" className="pb-library-status">
                        {notice}
                    </div>
                )}
                {organize.error && <p role="alert">{organize.error.message}</p>}
                {books.isLoading ? (
                    <p>正在找书…</p>
                ) : books.error ? (
                    <p role="alert">
                        {books.error.message} <Button onClick={() => void books.refetch()}>重试</Button>
                    </p>
                ) : matches.length ? (
                    <div className="pb-cards" data-family={family}>
                        {matches.map((book) => {
                            const edit = "/picture-books/" + book.id;
                            const disabled = book.busy || organize.isPending;
                            const mark = (action: OrganizeBook | "delete") => organize.mutate({ action, book });
                            const archive = book.archived ? "移出归档" : "归档";
                            const like = book.favorite ? "取消收藏" : "收藏";
                            return (
                                <article key={book.id}>
                                    <Link to={shelf && !book.publishedHold ? readPath(book.id) : edit}>
                                        <div>{book.cover ? <CachedResourceImage variant="thumbnail" storageKey={book.cover} alt={book.title} fallback="封面暂不可用" /> : <BookOpen size={46} />}</div>
                                        <h3 title={book.title}>{book.title}</h3>
                                    </Link>
                                    <small>
                                        {book.count} 页 · {bookStatus(book)}
                                        {book.progress && (book.progress.version !== book.version ? " · 有新版" : book.progress.finished ? " · 已读完" : book.progress.page > 0 ? " · 读到第 " + book.progress.page + " 页" : "")}
                                    </small>
                                    {!family && (
                                        <div className="pb-row">
                                            {shelf ? (
                                                <Link to={edit}>
                                                    <PencilLine />
                                                    编辑
                                                </Link>
                                            ) : book.version > 0 && !book.publishedHold ? (
                                                <Link to={edit + "/read"}>
                                                    <BookOpen />
                                                    共读
                                                </Link>
                                            ) : (
                                                <Link to={edit}>
                                                    {book.busy ? "进度" : "继续"}
                                                    <ArrowRight />
                                                </Link>
                                            )}
                                            <div className="pb-tools">
                                                <button title={like} aria-label={like + " " + book.title} aria-pressed={book.favorite} disabled={disabled} onClick={() => mark(book.favorite ? "unfavorite" : "favorite")}>
                                                    <Heart fill={book.favorite ? "currentColor" : "none"} />
                                                </button>
                                                <button title={archive} aria-label={archive + " " + book.title} disabled={disabled} onClick={() => mark(book.archived ? "unarchive" : "archive")}>
                                                    {book.archived ? <ArchiveRestore /> : <Archive />}
                                                </button>
                                                {!book.version && !book.busy && (
                                                    <Popconfirm title="删除这份草稿？" okText="删除" cancelText="取消" onConfirm={() => mark("delete")}>
                                                        <button disabled={disabled} aria-label={"删除草稿 " + book.title}>
                                                            <Trash2 />
                                                        </button>
                                                    </Popconfirm>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                    {shelf && !family && book.publishedHold && (
                                        <Link to={edit}>
                                            查看适龄提示
                                            <ArrowRight />
                                        </Link>
                                    )}
                                    {shelf && !family && !book.archived && !book.publishedHold && (
                                        <button className="pb-pick" aria-pressed={book.family} aria-label={(book.family ? "移出亲子书架 " : "加入亲子书架 ") + book.title} disabled={disabled} onClick={() => mark(book.family ? "unselect" : "select")}>
                                            <BookHeart />
                                            {book.family ? "已选入亲子书架" : "加入亲子书架"}
                                        </button>
                                    )}
                                </article>
                            );
                        })}
                    </div>
                ) : (
                    <p>
                        {family
                            ? "这里还没有故事。请家长从绘本书架选几本书吧。"
                            : query
                              ? "没有找到这本书"
                              : filter !== "全部"
                                ? "「" + filter + "」里还没有绘本。"
                                : items.length
                                  ? "所有绘本都在「已归档」里。"
                                  : shelf
                                    ? "还没有成书。制作完成后，绘本会出现在这里。"
                                    : "第一份草稿会保存在这里，随时回来接着做。"}
                    </p>
                )}
            </section>
        </>
    );
}

export default function PictureBooksPage({ shelf = false, read = false, roles = false }: { roles?: boolean; shelf?: boolean; read?: boolean }) {
    const user = useUserStore((s) => s.user?.id);
    const { id } = useParams();
    const [params] = useSearchParams();
    const family = (shelf || read) && params.get("family") === "1";
    if (!user) return null;
    return (
        <WorkspacePage className="pb-workspace">
            <div className="pb-root" key={user + "/" + (id ?? "") + "/" + family}>
                {!id && !family && <BookNavigation />}
                {roles ? <RoleLibrary user={user} /> : id ? read ? <BookReader user={user} id={id} family={family} /> : <BookEditor user={user} id={id} /> : <BookLibrary key={shelf ? "shelf" : "studio"} user={user} shelf={shelf} family={family} />}
            </div>
        </WorkspacePage>
    );
}
