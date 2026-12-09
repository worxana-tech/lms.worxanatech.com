'use client'

import { useState } from 'react'

export function CourseQueue({ courses }) {
  const [queue, setQueue] = useState(courses)
  const [notice, setNotice] = useState('')
  function publish(course) {
    setQueue(current => current.map(item => item.title === course.title ? { ...item, state: 'Published' } : item))
    setNotice(`${course.title} is published in this preview.`)
  }
  return <>
    <div className="demo-table-wrap">
      <table className="demo-table">
        <thead><tr><th scope="col">Course</th><th scope="col">Lessons</th><th scope="col">Status</th><th scope="col">Preview action</th></tr></thead>
        <tbody>{queue.map(course => <tr key={course.title}>
          <th scope="row">{course.title}</th><td>{course.lessons}</td>
          <td><span className="demo-state" data-state={course.state}>{course.state}</span></td>
          <td>{course.state === 'Draft' && <button className="demo-action" onClick={() => publish(course)}
            aria-label={`Publish demo course ${course.title}`}>Publish</button>}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {notice && <p className="notice" role="status">{notice}</p>}
  </>
}

export function AccessQueue({ orders }) {
  const [queue, setQueue] = useState(orders)
  const [notice, setNotice] = useState('')
  function approve(order) {
    setQueue(current => current.map(item => item.id === order.id ? { ...item, state: 'Access approved' } : item))
    setNotice(`Demo access approved for ${order.learner}.`)
  }
  return <>
    <div className="demo-table-wrap">
      <table className="demo-table">
        <thead><tr><th scope="col">Order</th><th scope="col">Learner and course</th><th scope="col">Amount</th><th scope="col">Status</th></tr></thead>
        <tbody>{queue.map(order => <tr key={order.id}>
          <th scope="row">{order.id}</th>
          <td>{order.learner}<span className="demo-secondary">{order.course}</span></td>
          <td>{order.amount}</td>
          <td><span className="demo-state" data-state={order.state}>{order.state}</span>
            {order.state === 'Payment verified' && <button className="demo-action" onClick={() => approve(order)}
              aria-label={`Approve demo access for ${order.learner}`}>Approve access</button>}
          </td>
        </tr>)}</tbody>
      </table>
    </div>
    {notice && <p className="notice" role="status">{notice}</p>}
  </>
}
