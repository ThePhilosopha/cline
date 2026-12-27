"use client";

import { ExternalLink, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { plainError } from "@/hooks/use-projects";
import { desktopClient } from "@/lib/desktop-client";
import { columnLetter, type SheetView } from "../../../sidecar/sheets/shared";
import { CloseButton, Notice, PanelFrame } from "./panel-parts";

const CELL = "border border-[var(--n-line)] px-2 py-1";

const NO_RESULT = "Open in Excel to calculate";

/** A spreadsheet to look at. Nimble never changes it. */
export function SheetPanel({
	projectId,
	path,
	onClose,
}: {
	projectId: string;
	/** Folder-relative. */
	path: string;
	onClose: () => void;
}) {
	const name = path.split("/").at(-1) ?? path;
	const [view, setView] = useState<SheetView>();
	const [shown, setShown] = useState(0);
	const [formula, setFormula] = useState<string>();
	const [problem, setProblem] = useState<string | null>(null);

	useEffect(() => {
		desktopClient
			.invoke<SheetView>(
				"open_sheet",
				{ id: projectId, path },
				{ timeoutMs: null },
			)
			.then(setView, (cause) =>
				setProblem(plainError(cause, "Nimble could not show this file.")),
			);
	}, [path, projectId]);

	const sheet = view?.sheets[shown];
	const letters = Array.from({ length: sheet?.columns ?? 0 }, (_, index) =>
		columnLetter(index),
	);
	return (
		<PanelFrame name={name}>
			<div className="flex min-h-0 min-w-0 flex-1 flex-col">
				<header className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--n-line)] px-3 py-2">
					<CloseButton onClose={onClose} />
					<h2
						className="mr-auto min-w-24 flex-1 truncate text-sm font-semibold text-foreground"
						title={path}
					>
						{name}
					</h2>
					<Button
						onClick={() =>
							void desktopClient
								.invoke("open_project_file", { id: projectId, path })
								.catch((cause) =>
									setProblem(
										plainError(cause, "Nimble could not open that file."),
									),
								)
						}
						size="sm"
						type="button"
						variant="ghost"
					>
						<ExternalLink aria-hidden="true" className="size-3.5" />
						Open in your app
					</Button>
				</header>
				{problem ? <Notice urgent>{problem}</Notice> : null}
				{view?.truncated ? (
					<Notice>
						This file is very long, so only the start of it was read.
					</Notice>
				) : null}
				{view && view.sheets.length > 1 ? (
					<nav
						aria-label="Sheets"
						className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--n-line)] px-3 py-1.5"
					>
						{view.sheets.map((each, index) => (
							<Button
								aria-current={index === shown ? "page" : undefined}
								key={each.name}
								onClick={() => {
									setShown(index);
									setFormula(undefined);
								}}
								size="sm"
								type="button"
								variant={index === shown ? "secondary" : "ghost"}
							>
								{each.name}
							</Button>
						))}
					</nav>
				) : null}
				{formula ? (
					<output className="block shrink-0 break-all border-b border-[var(--n-line)] px-4 py-1.5 font-mono text-xs text-foreground">
						{formula}
					</output>
				) : null}
				{!view && !problem ? (
					<output className="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground">
						<Loader2 aria-hidden="true" className="size-4 animate-spin" />
						Opening the file
					</output>
				) : null}
				{sheet ? (
					<div className="min-h-0 flex-1 overflow-auto">
						{sheet.rows.length === 0 ? (
							<p className="p-4 text-sm text-muted-foreground">
								This sheet is empty.
							</p>
						) : (
							<table className="border-collapse text-[12.5px] text-foreground">
								<thead className="bg-popover sticky top-0">
									<tr>
										<th className={CELL} scope="col">
											<span className="sr-only">Row</span>
										</th>
										{letters.map((letter) => (
											<th
												className={`${CELL} min-w-16 font-medium text-muted-foreground`}
												key={letter}
												scope="col"
											>
												{letter}
											</th>
										))}
									</tr>
								</thead>
								<tbody>
									{sheet.rows.map(({ row, cells }) => (
										<tr key={row}>
											<th
												className={`${CELL} font-medium text-muted-foreground`}
												scope="row"
											>
												{row}
											</th>
											{letters.map((letter, index) => {
												const cell = cells[index];
												return (
													<td
														className={`${CELL} max-w-80 truncate ${cell?.error ? "text-destructive" : ""}`}
														key={letter}
														title={
															cell?.formula !== undefined && !cell.shown
																? NO_RESULT
																: cell?.shown
														}
													>
														{cell?.formula === undefined ? (
															cell?.shown
														) : (
															<button
																className="w-full text-left underline decoration-dotted underline-offset-2"
																onClick={() =>
																	setFormula(`${letter}${row} =${cell.formula}`)
																}
																type="button"
															>
																{cell.shown || NO_RESULT}
															</button>
														)}
													</td>
												);
											})}
										</tr>
									))}
								</tbody>
							</table>
						)}
						{sheet.hidden > 0 ? (
							<p className="p-3 text-xs text-muted-foreground">
								{sheet.hidden} more rows are not shown here. Ask Nimble about
								them, or open the file in your app.
							</p>
						) : null}
					</div>
				) : null}
			</div>
		</PanelFrame>
	);
}
