import { PageHeader } from '@/components/brand/page-header'

export function ModulePage({ title, description }: { title: string; description: string }) {
  return (
    <main className="bg-[#F7F6F1] p-6 lg:p-8">
      <PageHeader eyebrow="E-Z Suite" title={title} description={description} />
    </main>
  )
}
