import { language } from '../../../shared/i18n'
import { MeetingDataManager } from '../components/MeetingDataManager'
import { useScrollMemory } from '../useScrollMemory'

export function MeetingData({ open }: { open: (id: string) => void }) {
  const zh = language().startsWith('zh')
  const scroll = useScrollMemory<HTMLDivElement>('meeting-data', true)
  return (
    <div data-testid="meeting-data-page" className="native-folder">
      <div className="native-library" ref={scroll}>
        <h1>{zh ? '数据管理' : 'Meeting data'}</h1>
        <MeetingDataManager openMeeting={open} standalone />
      </div>
    </div>
  )
}
