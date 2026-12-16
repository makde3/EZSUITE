import type { Metadata } from 'next'
import { PeopleBoard } from '@/components/people/people-board'

export const metadata: Metadata = {
  title: 'Équipes & People · EZ Suite',
}

export default function PeoplePage() {
  return <PeopleBoard />
}
