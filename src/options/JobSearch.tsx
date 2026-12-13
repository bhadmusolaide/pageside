import { useEffect, useState, useSyncExternalStore } from 'react';
import { getUiLocale, subscribeLocale, t } from '../lib/i18n';
import {
  DEFAULT_JOB_SEARCH_PROFILE,
  isJobSearchProfile,
  JOB_SEARCH_PROFILE_KEY,
  parseJobCriteria,
  type JobSearchProfile,
} from '../lib/jobSearch';

type CriteriaKey = keyof JobSearchProfile;

const CRITERIA_FIELDS: Array<{ key: CriteriaKey; labelKey: string; helpKey: string }> = [
  { key: 'roleKeywords', labelKey: 'jobSearch.roles', helpKey: 'jobSearch.rolesHelp' },
  { key: 'locations', labelKey: 'jobSearch.locations', helpKey: 'jobSearch.locationsHelp' },
  { key: 'mustHave', labelKey: 'jobSearch.mustHave', helpKey: 'jobSearch.mustHaveHelp' },
  { key: 'dealBreakers', labelKey: 'jobSearch.dealBreakers', helpKey: 'jobSearch.dealBreakersHelp' },
  { key: 'preferences', labelKey: 'jobSearch.preferences', helpKey: 'jobSearch.preferencesHelp' },
];

function toFormValues(profile: JobSearchProfile): Record<CriteriaKey, string> {
  return Object.fromEntries(
    CRITERIA_FIELDS.map(({ key }) => [key, profile[key].join('\n')])
  ) as Record<CriteriaKey, string>;
}

function toProfile(values: Record<CriteriaKey, string>): JobSearchProfile {
  return {
    roleKeywords: parseJobCriteria(values.roleKeywords),
    locations: parseJobCriteria(values.locations),
    mustHave: parseJobCriteria(values.mustHave),
    dealBreakers: parseJobCriteria(values.dealBreakers),
    preferences: parseJobCriteria(values.preferences),
  };
}

export function JobSearch({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
  useSyncExternalStore(subscribeLocale, getUiLocale, getUiLocale);
  const [values, setValues] = useState(() => toFormValues(DEFAULT_JOB_SEARCH_PROFILE));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    let active = true;
    chrome.storage.local.get(JOB_SEARCH_PROFILE_KEY)
      .then(result => {
        if (!active) return;
        const stored = result[JOB_SEARCH_PROFILE_KEY];
        setValues(toFormValues(isJobSearchProfile(stored) ? stored : DEFAULT_JOB_SEARCH_PROFILE));
        setLoading(false);
      })
      .catch(error => {
        if (!active) return;
        setNotice({ kind: 'error', message: t('jobSearch.loadError', { error: (error as Error).message }) });
        setLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  function update(key: CriteriaKey, value: string): void {
    setValues(previous => ({ ...previous, [key]: value }));
    setDirty(true);
    setNotice(null);
  }

  async function save(): Promise<void> {
    setSaving(true);
    setNotice(null);
    try {
      await chrome.storage.local.set({ [JOB_SEARCH_PROFILE_KEY]: toProfile(values) });
      setDirty(false);
      setNotice({ kind: 'success', message: t('jobSearch.saved') });
    } catch (error) {
      setNotice({ kind: 'error', message: t('jobSearch.saveError', { error: (error as Error).message }) });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div className="text-center text-gray-600 py-8">{t('jobSearch.loading')}</div>;
  }

  return (
    <div className="max-w-2xl mx-auto">
      <div className="flex items-center gap-2 mb-2">
        <h2 className="text-lg font-semibold text-gray-900">{t('jobSearch.title')}</h2>
        {dirty && (
          <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900" role="status">
            {t('jobSearch.unsaved')}
          </span>
        )}
      </div>
      <p className="text-sm text-gray-700 mb-5">{t('jobSearch.intro')}</p>

      {notice && (
        <div
          className={`mb-4 rounded border px-4 py-3 text-sm ${notice.kind === 'error' ? 'border-red-300 bg-red-50 text-red-800' : 'border-green-300 bg-green-50 text-green-800'}`}
          role={notice.kind === 'error' ? 'alert' : 'status'}
        >
          {notice.message}
        </div>
      )}

      <div className="space-y-4">
        {CRITERIA_FIELDS.map(({ key, labelKey, helpKey }) => (
          <div key={key}>
            <label htmlFor={`sr-job-${key}`} className="block text-sm font-medium text-gray-800 mb-1">
              {t(labelKey)}
            </label>
            <textarea
              id={`sr-job-${key}`}
              className="w-full min-h-20 rounded border border-gray-400 bg-white px-3 py-2 text-sm text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700"
              value={values[key]}
              onChange={event => update(key, event.target.value)}
              aria-describedby={`sr-job-${key}-help`}
            />
            <p id={`sr-job-${key}-help`} className="mt-1 text-xs text-gray-600">{t(helpKey)}</p>
          </div>
        ))}
      </div>

      <section className="mt-6 rounded border border-blue-200 bg-blue-50 p-4" aria-labelledby="sr-job-scoring-title">
        <h3 id="sr-job-scoring-title" className="text-sm font-semibold text-blue-950">{t('jobSearch.scoringTitle')}</h3>
        <p className="mt-1 text-sm text-blue-900">{t('jobSearch.scoringHelp')}</p>
      </section>

      <button
        type="button"
        className="mt-5 min-h-11 rounded bg-blue-700 px-5 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-800"
        disabled={!dirty || saving}
        onClick={() => void save()}
      >
        {saving ? t('jobSearch.saving') : t('jobSearch.save')}
      </button>
    </div>
  );
}
