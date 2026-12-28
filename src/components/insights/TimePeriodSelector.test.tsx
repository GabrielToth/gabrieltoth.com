import { fireEvent, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { renderInsights } from "@/test-utils/insights-render"
import { TimePeriodSelector } from "./TimePeriodSelector"

describe("TimePeriodSelector", () => {
    it("renders all time period options", () => {
        const mockOnChange = vi.fn()
        renderInsights(
            <TimePeriodSelector
                selectedPeriod="7d"
                onPeriodChange={mockOnChange}
                dateFrom=""
                dateTo=""
                onDateRangeChange={vi.fn()}
            />
        )

        expect(screen.getByText("Last 7 days")).toBeInTheDocument()
        expect(screen.getByText("Last 30 days")).toBeInTheDocument()
        expect(screen.getByText("Last 90 days")).toBeInTheDocument()
    })

    it("highlights the selected period", () => {
        const mockOnChange = vi.fn()
        renderInsights(
            <TimePeriodSelector
                selectedPeriod="30d"
                onPeriodChange={mockOnChange}
                dateFrom=""
                dateTo=""
                onDateRangeChange={vi.fn()}
            />
        )

        const thirtyDaysButton = screen.getByText("Last 30 days")
        expect(thirtyDaysButton).toHaveClass("bg-primary")
    })

    it("calls onPeriodChange when a period is clicked", async () => {
        const user = userEvent.setup()
        const mockOnChange = vi.fn()
        renderInsights(
            <TimePeriodSelector
                selectedPeriod="7d"
                onPeriodChange={mockOnChange}
                dateFrom=""
                dateTo=""
                onDateRangeChange={vi.fn()}
            />
        )

        const ninetyDaysButton = screen.getByText("Last 90 days")
        await user.click(ninetyDaysButton)

        expect(mockOnChange).toHaveBeenCalledWith("90d")
    })

    it("displays the time period label", () => {
        const mockOnChange = vi.fn()
        renderInsights(
            <TimePeriodSelector
                selectedPeriod="7d"
                onPeriodChange={mockOnChange}
                dateFrom=""
                dateTo=""
                onDateRangeChange={vi.fn()}
            />
        )

        expect(screen.getByText("Time Period:")).toBeInTheDocument()
    })

    it("reports a custom date range from the date inputs", () => {
        const onDateRangeChange = vi.fn()
        renderInsights(
            <TimePeriodSelector
                selectedPeriod="custom"
                onPeriodChange={vi.fn()}
                dateFrom="2026-01-01"
                dateTo="2026-01-31"
                onDateRangeChange={onDateRangeChange}
            />
        )

        const fromInput = screen.getByLabelText("From") as HTMLInputElement
        const toInput = screen.getByLabelText("To") as HTMLInputElement
        expect(fromInput.value).toBe("2026-01-01")
        expect(toInput.value).toBe("2026-01-31")

        fireEvent.change(fromInput, { target: { value: "2026-02-01" } })

        expect(onDateRangeChange).toHaveBeenCalledWith(
            "2026-02-01",
            "2026-01-31"
        )
    })
})
