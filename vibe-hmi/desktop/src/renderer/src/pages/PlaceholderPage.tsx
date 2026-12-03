import { Empty } from 'antd'
import { PAGES, type PageId } from './registry'

/** 还没迁到新界面的页面：说明情况，告诉用户这期间去哪儿用 */
export function PlaceholderPage({ page }: { page: PageId }) {
  const meta = PAGES.find((item) => item.id === page)
  return (
    <div className="grid h-full place-items-center">
      <Empty description={`「${meta?.name ?? page}」还没有迁到新界面。迁移期间请继续使用原来的上位机（vibe-hmi.exe）。`} />
    </div>
  )
}
