import CaptureWorkflowQueue from '@/components/CaptureWorkflowQueue'
export default function Page({searchParams = {}}) {
 return <CaptureWorkflowQueue mode="flagged" batch={typeof searchParams.batch === 'string' ? searchParams.batch : ''}/>
}
