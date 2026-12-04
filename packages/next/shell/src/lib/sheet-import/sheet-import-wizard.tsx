'use client';

import {
  assertWizardDefinition,
  entryStep,
  readStepChoice,
  readStepDraft,
  type SheetLayout,
  type SheetProblem,
  type WizardDefinition,
  type WizardStep,
} from '@entifix/core';
import {
  Alert,
  Button,
  ButtonLink,
  Card,
  Cluster,
  Stack,
  Text,
  useLocale,
  useTranslateKey,
  Wizard,
} from '@entifix/react-controls';
import { TextInput } from '@entifix/react-controls/primitives';
import { useWizard } from '@entifix/react-integration';
import { useRouter } from 'next/navigation';
import {
  type ChangeEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useLocaleHref } from '../i18n/locale-link.js';
import { useWizardDraft } from '../wizard/use-wizard-draft.js';
import {
  useFollowWizardStepUrl,
  useWizardStepUrl,
} from '../wizard/use-wizard-step-param.js';

/**
 * What a sheet came to in the browser: the rows that can be imported, every
 * row's problem, every row read — for the service to check again, since it
 * never trusts this preview — and the rows that could not be read, for the
 * import's record to count
 * ([ADR 0037](../../../../../../docs/adr/0037-a-sheet-import-is-a-record-and-a-row-is-one-unit.md)).
 */
export interface InterpretedSheet<Row, C extends string = string> {
  readonly rows: readonly Row[];
  readonly problems: readonly SheetProblem<C>[];
  readonly readable: readonly Row[];
  readonly unread: readonly SheetProblem<C>[];
}

/** An interpreted sheet, and what keeps it as a whole from being read. */
export type InterpretedSheetWhole<
  Row,
  C extends string = string,
> = InterpretedSheet<Row, C> & {
  /** What keeps the sheet as a whole from being read (row 1). */
  readonly sheetProblems: readonly SheetProblem<C>[];
};

/** What the file step keeps in the draft: the sheet read, and its key. */
export interface ReadSheet<
  Row,
  C extends string = string,
> extends InterpretedSheet<Row, C> {
  readonly fileName: string;
  /** The import's `Idempotency-Key`, fresh for every sheet chosen. */
  readonly key: string;
}

/** How a submitted import answered: its record's id, or a refusal's code. */
export type SheetImportOutcome =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly code: string };

/** A question asked before the sheet, such as how to leave what it loads. */
export interface SheetImportChoice {
  readonly id: string;
  readonly options: readonly [string, ...string[]];
  /** The option taken before the person picks one. */
  readonly initial: string;
}

/** The copy a sheet import shows, every key overridable. */
export type SheetImportCopyLeaf =
  | 'steps.choice'
  | 'steps.file'
  | 'steps.preview'
  | 'choice.question'
  | 'file.prompt'
  | 'file.label'
  | 'file.template'
  | 'file.reading'
  | 'file.read'
  | 'file.unreadable'
  | 'file.required'
  | 'preview.prompt'
  | 'preview.ready'
  | 'preview.rejected'
  | 'preview.row'
  | 'preview.column'
  | 'preview.reason'
  | 'preview.failed';

export interface SheetImportWizardProps<Row, C extends string, Payload> {
  /** The wizard's key: its draft's address, its step URL and its test ids. */
  readonly wizardKey: string;
  /** The workspace address its draft is kept under. */
  readonly address: string;
  readonly layout: SheetLayout<C>;
  /** A copy key by its leaf; anything unanswered reads `shell:sheetImport`. */
  readonly copy?: (leaf: SheetImportCopyLeaf) => string | undefined;
  /** A choice's option label and hint keys. */
  readonly optionCopy?: (option: string) => {
    readonly label: string;
    readonly hint?: string;
  };
  readonly choice?: SheetImportChoice;
  /** The template a person fills in, as CSV, in a sheet locale. */
  readonly template: (sheetLocale: string) => string;
  /** The template's file name in a sheet locale. */
  readonly templateFileName: (sheetLocale: string) => string;
  /** The cells of a chosen file — CSV or a workbook's first sheet. */
  readonly readTable: (file: File) => Promise<readonly (readonly unknown[])[]>;
  /**
   * The table as rows and problems, in the person's locale — at once, or
   * after reading what the rows may name (the brands a catalog knows, say).
   */
  readonly interpret: (
    table: readonly (readonly unknown[])[],
    locale: string,
  ) => InterpretedSheetWhole<Row, C> | Promise<InterpretedSheetWhole<Row, C>>;
  readonly payloadOf: (
    sheet: ReadSheet<Row, C>,
    choice: string | undefined,
  ) => Payload;
  readonly submit: (
    key: string,
    payload: Payload,
  ) => Promise<SheetImportOutcome>;
  /** More the preview says about the rows, below the count ready. */
  readonly summary?: (
    sheet: ReadSheet<Row, C>,
    choice: string | undefined,
  ) => ReactNode;
  /**
   * More a refused row's reason says, after the refusal's own words — the
   * values a cell may hold, say, rather than leave a person guessing.
   */
  readonly problemNote?: (problem: SheetProblem<C>) => ReactNode;
  /** Where the import's record is, for a host that does not say otherwise. */
  readonly recordHref: (id: string) => string;
  /** A step the host opened at — a workspace tab's third address segment. */
  readonly step?: string;
  /** Where to go once the import answered, in place of its record. */
  readonly onFinished?: (result: { readonly id: string }) => void;
}

/** The locale a sheet's headers and template are written in. */
export const sheetLocaleOf = (
  layout: SheetLayout<string>,
  locale: string,
): string => {
  const locales = Object.keys(layout.headers);
  const language = locale.replace(/-.*$/, '');
  return locales.includes(locale)
    ? locale
    : locales.includes(language)
      ? language
      : (locales[0] ?? locale);
};

/** The two or three steps of a sheet import, `choice` first when asked. */
export const sheetImportWizard = (
  key: string,
  copyKey: (leaf: SheetImportCopyLeaf) => string,
  choice?: SheetImportChoice,
): WizardDefinition => {
  const steps: WizardStep[] = [
    ...(choice === undefined
      ? []
      : [
          {
            id: choice.id,
            kind: 'choice' as const,
            labelKey: copyKey('steps.choice'),
            options: choice.options,
            to: ['file'],
          },
        ]),
    {
      id: 'file',
      kind: 'form',
      labelKey: copyKey('steps.file'),
      to: ['preview'],
    },
    {
      id: 'preview',
      kind: 'summary',
      labelKey: copyKey('steps.preview'),
      to: [],
    },
  ];
  const definition: WizardDefinition = { key, steps };
  assertWizardDefinition(definition);
  return definition;
};

const NO_SHEET: ReadSheet<never, never> = {
  fileName: '',
  key: '',
  rows: [],
  problems: [],
  readable: [],
  unread: [],
};

/** The file step's answer, or nothing read before a sheet was chosen. */
export const readSheetOf = <Row, C extends string>(
  values: Readonly<Record<string, unknown>>,
): ReadSheet<Row, C> =>
  typeof values['fileName'] === 'string' &&
  typeof values['key'] === 'string' &&
  Array.isArray(values['readable'])
    ? (values as unknown as ReadSheet<Row, C>)
    : NO_SHEET;

/** A sheet that can be imported: nothing wrong with it whole, and a row. */
export const isSheetImportable = (sheet: ReadSheet<unknown, string>): boolean =>
  sheet.rows.length > 0 &&
  sheet.problems.every(problem => problem.rowNumber > 1);

/**
 * Load records from a sheet: an optional question, which sheet, and a review
 * of what will and will not be imported, ending in one import carrying every
 * row ([ADR 0037](../../../../../../docs/adr/0037-a-sheet-import-is-a-record-and-a-row-is-one-unit.md)).
 *
 * **The sheet is read here and never uploaded.** The draft keeps the rows
 * read (JSON) and the import's key, so a refreshed tab resumes the review and
 * a resubmit after a lost answer resumes the import rather than doubling it.
 */
export function SheetImportWizard<Row, C extends string, Payload>(
  props: SheetImportWizardProps<Row, C, Payload>,
) {
  const { wizardKey, choice, step, onFinished } = props;
  const translateKey = useTranslateKey();
  const router = useRouter();
  const withLocale = useLocaleHref();
  const { copy } = props;
  const copyKey = useCallback(
    (leaf: SheetImportCopyLeaf) => copy?.(leaf) ?? `shell:sheetImport.${leaf}`,
    [copy],
  );
  // Declared once per flow: a host passes `copy` and `choice` as constants.
  const definition = useMemo(
    () => sheetImportWizard(wizardKey, copyKey, choice),
    [wizardKey, copyKey, choice],
  );
  const labelKeys: Readonly<Record<string, string>> = Object.fromEntries(
    definition.steps.map(one => [one.id, one.labelKey]),
  );
  const labelOf = (id: string) => translateKey(String(labelKeys[id]));

  const draft = useWizardDraft(props.address);
  const writeStep = useWizardStepUrl();
  const wizard = useWizard({ definition, draft, onStepChange: writeStep });
  useFollowWizardStepUrl({
    activeStep: wizard.activeStep,
    entryStep: entryStep(definition).id,
    goTo: wizard.goTo,
  });

  const opened = useRef(false);
  const goTo = wizard.goTo;
  useEffect(() => {
    if (opened.current || step === undefined) return;
    opened.current = true;
    goTo(step);
  }, [step, goTo]);

  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [blocked, setBlocked] = useState(false);

  const sheet = readSheetOf<Row, C>(readStepDraft(wizard.state, 'file'));
  const chosen =
    choice === undefined
      ? undefined
      : (readStepChoice(wizard.state, choice.id) ?? choice.initial);

  const advance = () => {
    if (wizard.activeStep === 'file' && !isSheetImportable(sheet)) {
      setBlocked(true);
      return;
    }
    setBlocked(false);
    wizard.next();
  };

  const finish = async () => {
    setSubmitting(true);
    setFailure(undefined);
    const outcome = await props.submit(
      sheet.key,
      props.payloadOf(sheet, chosen),
    );
    setSubmitting(false);
    if (!outcome.ok) {
      setFailure(outcome.code);
      return;
    }
    // Answered means committed: every row its own unit, the record last.
    draft.clear();
    if (onFinished !== undefined) onFinished({ id: outcome.id });
    else router.push(withLocale(props.recordHref(outcome.id)));
  };

  return (
    <Wizard
      steps={wizard.steps.map(({ id, status }) => ({
        id,
        label: labelOf(id),
        status,
      }))}
      activeStep={wizard.activeStep}
      title={labelOf(wizard.activeStep)}
      canFinish={wizard.canFinish}
      isSubmitting={submitting}
      onNext={advance}
      onFinish={() => void finish()}
      onPrevious={
        wizard.state.history.length > 0 ? () => wizard.previous() : undefined
      }
      onStepChange={stepId => wizard.goTo(stepId)}
    >
      {choice !== undefined && wizard.activeStep === choice.id ? (
        <ChoiceStep
          choice={choice}
          chosen={chosen}
          question={copyKey('choice.question')}
          optionCopy={props.optionCopy}
          choose={option =>
            wizard.setStepValue(choice.id, { kind: 'choice', option })
          }
        />
      ) : wizard.activeStep === 'file' ? (
        <FileStep
          {...props}
          copyKey={copyKey}
          sheet={sheet}
          blocked={blocked}
          keep={read => {
            setBlocked(false);
            wizard.setStepValue('file', {
              kind: 'form',
              values: read as unknown as Record<string, never>,
            });
          }}
        />
      ) : (
        <PreviewStep
          {...props}
          copyKey={copyKey}
          sheet={sheet}
          chosen={chosen}
          failure={failure}
        />
      )}
    </Wizard>
  );
}

function ChoiceStep({
  choice,
  chosen,
  question,
  optionCopy,
  choose,
}: {
  readonly choice: SheetImportChoice;
  readonly chosen: string | undefined;
  readonly question: string;
  readonly optionCopy: SheetImportWizardProps<
    unknown,
    string,
    unknown
  >['optionCopy'];
  readonly choose: (option: string) => void;
}) {
  const translateKey = useTranslateKey();
  return (
    <Card>
      <Stack gap="s">
        <Text weight="medium">{translateKey(question)}</Text>
        <Cluster gap="xs" align="stretch">
          {choice.options.map(option => {
            const copy = optionCopy?.(option) ?? { label: option };
            return (
              <Button
                key={option}
                type="button"
                variant={chosen === option ? 'primary' : 'secondary'}
                aria-pressed={chosen === option}
                onClick={() => choose(option)}
              >
                <Stack gap="3xs" align="start" className="text-left">
                  <span>{translateKey(copy.label)}</span>
                  {copy.hint === undefined ? null : (
                    <span className="text-step-xs">
                      {translateKey(copy.hint)}
                    </span>
                  )}
                </Stack>
              </Button>
            );
          })}
        </Cluster>
      </Stack>
    </Card>
  );
}

/** A problem's column as the sheet's header names it; nothing for the sheet. */
const columnLabel = <C extends string>(
  layout: SheetLayout<C>,
  sheetLocale: string,
  column: C | undefined,
): string => {
  if (column === undefined) return '';
  const headers = layout.headers[sheetLocale];
  return headers === undefined ? column : headers[column];
};

function FileStep<Row, C extends string, Payload>({
  wizardKey,
  layout,
  template,
  templateFileName,
  readTable,
  interpret,
  copyKey,
  sheet,
  blocked,
  keep,
}: SheetImportWizardProps<Row, C, Payload> & {
  readonly copyKey: (leaf: SheetImportCopyLeaf) => string;
  readonly sheet: ReadSheet<Row, C>;
  readonly blocked: boolean;
  readonly keep: (sheet: ReadSheet<Row, C>) => void;
}) {
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const [reading, setReading] = useState(false);
  const [unreadable, setUnreadable] = useState(false);
  const sheetLocale = sheetLocaleOf(layout, locale);
  const sheetProblems = sheet.problems.filter(
    problem => problem.rowNumber === 1,
  );
  const inputId = `${wizardKey}-file`;

  const read = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file === undefined) return;
    setReading(true);
    setUnreadable(false);
    try {
      const { sheetProblems: whole, ...read } = await interpret(
        await readTable(file),
        locale,
      );
      keep({
        ...read,
        problems: [...whole, ...read.problems],
        fileName: file.name,
        // A new sheet is a new import: a fresh key, so it never replays the
        // answer an earlier sheet got.
        key: globalThis.crypto.randomUUID(),
      });
    } catch {
      setUnreadable(true);
    } finally {
      setReading(false);
    }
  };

  const href = `data:text/csv;charset=utf-8,${encodeURIComponent(template(sheetLocale))}`;

  return (
    <Card>
      <Stack gap="s">
        <Text>{translateKey(copyKey('file.prompt'))}</Text>
        <Cluster gap="xs">
          <ButtonLink
            variant="secondary"
            size="sm"
            href={href}
            download={templateFileName(sheetLocale)}
          >
            {translateKey(copyKey('file.template'))}
          </ButtonLink>
        </Cluster>
        <Stack gap="2xs">
          <label htmlFor={inputId} className="text-step--1 font-semibold">
            {translateKey(copyKey('file.label'))}
          </label>
          <TextInput
            id={inputId}
            name="sheet"
            type="file"
            accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="min-w-0 w-full"
            onChange={event => void read(event)}
          />
        </Stack>
        <div aria-live="polite">
          {reading ? (
            <Text>{translateKey(copyKey('file.reading'))}</Text>
          ) : null}
          {sheet.fileName !== '' && !reading ? (
            <Text data-testid={`${wizardKey}-read`}>
              {translateKey(copyKey('file.read'), {
                file: sheet.fileName,
                ready: sheet.rows.length,
                rejected: sheet.problems.length,
              })}
            </Text>
          ) : null}
        </div>
        {unreadable ? (
          <Alert tone="danger">
            {translateKey(copyKey('file.unreadable'))}
          </Alert>
        ) : null}
        {sheetProblems.length > 0 ? (
          <Alert tone="danger" data-testid={`${wizardKey}-sheet-problems`}>
            <ul>
              {sheetProblems.map(problem => (
                <li key={`${problem.code}-${String(problem.column)}`}>
                  {translateKey(`errors:${problem.code}`)}{' '}
                  {columnLabel(layout, sheetLocale, problem.column)}
                </li>
              ))}
            </ul>
          </Alert>
        ) : null}
        {blocked ? (
          <Alert tone="warning">{translateKey(copyKey('file.required'))}</Alert>
        ) : null}
      </Stack>
    </Card>
  );
}

function PreviewStep<Row, C extends string, Payload>({
  wizardKey,
  layout,
  summary,
  problemNote,
  copyKey,
  sheet,
  chosen,
  failure,
}: SheetImportWizardProps<Row, C, Payload> & {
  readonly copyKey: (leaf: SheetImportCopyLeaf) => string;
  readonly sheet: ReadSheet<Row, C>;
  readonly chosen: string | undefined;
  readonly failure: string | undefined;
}) {
  const translateKey = useTranslateKey();
  const sheetLocale = sheetLocaleOf(layout, useLocale());
  const { problems } = sheet;

  return (
    <Card>
      <Stack gap="s">
        <Text>{translateKey(copyKey('preview.prompt'))}</Text>
        <Text weight="medium" data-testid={`${wizardKey}-ready`}>
          {translateKey(copyKey('preview.ready'), { count: sheet.rows.length })}
        </Text>
        {summary?.(sheet, chosen)}
        {problems.length > 0 ? (
          <Stack gap="2xs">
            <Text weight="medium" data-testid={`${wizardKey}-rejected`}>
              {translateKey(copyKey('preview.rejected'), {
                count: problems.length,
              })}
            </Text>
            <div className="overflow-x-auto">
              <table className="text-step--1 w-full">
                <thead>
                  <tr>
                    <th scope="col" className="text-left">
                      {translateKey(copyKey('preview.row'))}
                    </th>
                    <th scope="col" className="text-left">
                      {translateKey(copyKey('preview.column'))}
                    </th>
                    <th scope="col" className="text-left">
                      {translateKey(copyKey('preview.reason'))}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {problems.map(problem => (
                    <tr
                      key={`${String(problem.rowNumber)}-${problem.code}-${String(problem.column)}`}
                    >
                      <td>{problem.rowNumber}</td>
                      <td>
                        {columnLabel(layout, sheetLocale, problem.column)}
                      </td>
                      <td>
                        {translateKey(`errors:${problem.code}`)}
                        {problemNote === undefined ? null : (
                          <> {problemNote(problem)}</>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Stack>
        ) : null}
        {failure === undefined ? null : (
          <Alert tone="danger" data-testid={`${wizardKey}-failed`}>
            {translateKey(copyKey('preview.failed'))}{' '}
            {translateKey(`errors:${failure}`)}
          </Alert>
        )}
      </Stack>
    </Card>
  );
}
