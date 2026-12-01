interface GuideViewProps {
  onApplyExampleKeyword: (keyword: string) => void;
}

const EXAMPLE_PROMPTS = [
  {
    keyword: 'Analytical Exposition kelas 11 SMA',
    note: 'Menghasilkan teks bacaan argumentatif berbahasa Inggris dengan pertanyaan thesis, arguments, reiteration, serta pembahasan bahasa Indonesia.',
  },
  {
    keyword: 'Persamaan Kuadrat & Diskriminan HOTS',
    note: 'Menyusun soal penerapan akar persamaan kuadrat lengkap dengan langkah aljabar di bagian pembahasan.',
  },
  {
    keyword: 'Pancasila sebagai Dasar Negara dan Pandangan Hidup',
    note: 'Membuat soal studi kasus dan implementasi konsep kewarganegaraan sesuai tingkat kesulitan.',
  },
  {
    keyword: 'Query SQL JOIN, GROUP BY, dan Subquery',
    note: 'Menyajikan skenario tabel relasional dan menguji ketepatan sintaks serta logika kueri.',
  },
];

export function GuideView({ onApplyExampleKeyword }: GuideViewProps) {
  return (
    <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:py-10">
      <div className="border-b border-[var(--border-hairline)] pb-5">
        <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
          Panduan Belajar Terstruktur
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
          Cara memaksimalkan kata kunci topik, alokasi waktu, dan tingkat kesulitan untuk hasil
          belajar yang terukur.
        </p>
      </div>

      <div className="mt-6 space-y-5 sm:mt-7 sm:space-y-6">
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6">
          <h2 className="text-base font-bold text-[var(--text-primary)]">
            01. Merumuskan Kata Kunci Soal yang Tepat
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
            Semakin spesifik kata kunci yang Anda masukkan, semakin terarah pula variasi soal dan
            stimulus bacaan yang disusun AI. Anda dapat menyebutkan jenjang pendidikan atau
            sub-topik tertentu langsung di dalam kata kunci.
          </p>

          <div className="mt-4 divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)]">
            {EXAMPLE_PROMPTS.map((item) => (
              <div
                key={item.keyword}
                className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="sm:pr-4">
                  <p className="text-sm font-semibold text-[var(--text-primary)]">{item.keyword}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {item.note}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onApplyExampleKeyword(item.keyword)}
                  className="min-h-[40px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--accent-soft)] whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  Coba Topik Ini
                </button>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6">
          <h2 className="text-base font-bold text-[var(--text-primary)]">
            02. Memilih Tingkat Kesulitan dan Durasi Waktu
          </h2>
          <div className="mt-3 grid grid-cols-1 gap-3.5 sm:grid-cols-2 text-sm text-[var(--text-secondary)]">
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-4">
              <p className="font-semibold text-[var(--text-primary)]">Tahap Pengenalan Materi</p>
              <p className="mt-1 text-xs leading-relaxed">
                Gunakan tingkat{' '}
                <span className="font-semibold text-[var(--text-primary)]">Dasar</span>, 5–10
                soal, dan{' '}
                <span className="font-semibold text-[var(--text-primary)]">Mode Belajar</span>{' '}
                tanpa batas waktu agar dapat mengecek pembahasan setiap butir soal secara
                langsung.
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-4">
              <p className="font-semibold text-[var(--text-primary)]">
                Simulasi Ujian &amp; Evaluasi
              </p>
              <p className="mt-1 text-xs leading-relaxed">
                Gunakan tingkat{' '}
                <span className="font-semibold text-[var(--text-primary)]">Menengah</span> atau{' '}
                <span className="font-semibold text-[var(--text-primary)]">Sulit / HOTS</span>{' '}
                dengan{' '}
                <span className="font-semibold text-[var(--text-primary)]">Mode Ujian</span>{' '}
                berbatas waktu (hingga 50 soal per sesi, misalnya 45–60 menit) lalu pelajari
                pemetaan sub-konsep di akhir.
              </p>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6">
          <h2 className="text-base font-bold text-[var(--text-primary)]">
            03. Menggunakan Kisi-kisi dari Guru
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
            Jika guru membagikan kisi-kisi dalam bentuk daftar teks, dokumen Word (.docx), slide
            PowerPoint (.pptx), PDF, Excel (.xlsx), atau foto/screenshot tabel indikator, Anda
            dapat melampirkannya langsung pada formulir Buat Latihan. AI akan memetakan soal
            secara merata ke seluruh indikator yang tercantum.
          </p>
        </section>
      </div>
    </main>
  );
}
